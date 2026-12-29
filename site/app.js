"use strict";

const COLORS = [
  "#178a78",
  "#e17c43",
  "#5677c8",
  "#b45d8f",
  "#8a7bc2",
  "#b08a36",
  "#3e8dba",
  "#cb5d59"
];
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const SVG_NS = "http://www.w3.org/2000/svg";
const fileInput = document.querySelector("#file-input");
const dropzone = document.querySelector("#dropzone");
const themeToggle = document.querySelector("#theme-toggle");
const normalizeToggle = document.querySelector("#normalize-toggle");
const fileList = document.querySelector("#file-list");
const fileCount = document.querySelector("#file-count");
const pointCount = document.querySelector("#point-count");
const clearButton = document.querySelector("#clear-button");
const status = document.querySelector("#status");
const chart = document.querySelector("#chart");
const chartEmpty = document.querySelector("#chart-empty");
const legend = document.querySelector("#legend");

let nextId = 0;
let datasets = [];
const colorSchemePreference = window.matchMedia?.("(prefers-color-scheme: dark)");
let themeWasManuallyChanged = false;

function setTheme(isDark) {
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  themeToggle.setAttribute("aria-checked", String(isDark));
  document.querySelector('meta[name="theme-color"]').content = isDark ? "#101714" : "#f4f6f8";
}

function colorForIndex(index) {
  return COLORS[index] ?? `hsl(${(index * 137.508) % 360} 58% 42%)`;
}

function parseRecords(text, delimiter) {
  const records = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && field.trim() === "") {
      field = "";
      inQuotes = true;
    } else if (character === delimiter) {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      row.push(field);
      if (row.some((value) => value.trim() !== "")) {
        records.push(row);
      }
      row = [];
      field = "";
      if (character === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
    } else {
      field += character;
    }
  }

  if (inQuotes) {
    throw new Error("The CSV contains an unclosed quoted field.");
  }

  row.push(field);
  if (row.some((value) => value.trim() !== "")) {
    records.push(row);
  }
  return records;
}

function parseCsv(text) {
  const cleanText = text.replace(/^\uFEFF/, "");
  let records;
  let xIndex;
  let yIndex;

  for (const delimiter of [",", ";", "\t"]) {
    const candidate = parseRecords(cleanText, delimiter);
    const header = candidate[0]?.map((column) => column.trim());
    const candidateX = header?.indexOf("myData2") ?? -1;
    const candidateY = header?.indexOf("myData3") ?? -1;
    if (candidateX !== -1 && candidateY !== -1) {
      records = candidate;
      xIndex = candidateX;
      yIndex = candidateY;
      break;
    }
  }

  if (!records) {
    throw new Error("Required columns myData2 and myData3 were not found in the CSV header.");
  }

  const points = [];
  let skippedRows = 0;

  for (const row of records.slice(1)) {
    const rawX = row[xIndex]?.trim() ?? "";
    const rawY = row[yIndex]?.trim() ?? "";
    const x = rawX === "" ? NaN : Number(rawX);
    const y = rawY === "" ? NaN : Number(rawY);

    if (Number.isFinite(x) && Number.isFinite(y)) {
      points.push({ x, y });
    } else {
      skippedRows += 1;
    }
  }

  if (points.length === 0) {
    throw new Error("No rows with valid numeric myData2 and myData3 values were found.");
  }

  const ranges = points.reduce(
    (current, point) => ({
      minX: Math.min(current.minX, point.x),
      maxX: Math.max(current.maxX, point.x),
      minY: Math.min(current.minY, point.y),
      maxY: Math.max(current.maxY, point.y)
    }),
    { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }
  );

  return { points, skippedRows, ranges };
}

function setStatus(message, kind = "") {
  status.textContent = message;
  if (kind) {
    status.dataset.kind = kind;
  } else {
    delete status.dataset.kind;
  }
}

async function addFiles(fileCollection) {
  const files = Array.from(fileCollection);
  if (files.length === 0) {
    return;
  }

  const added = [];
  const failures = [];

  for (const file of files) {
    if (file.size > MAX_FILE_SIZE) {
      failures.push(`${file.name}: files must be 10 MB or smaller.`);
      continue;
    }

    try {
      const parsed = parseCsv(await file.text());
      const dataset = {
        id: nextId,
        name: file.name || `Dataset ${nextId + 1}`,
        color: colorForIndex(nextId),
        points: parsed.points,
        skippedRows: parsed.skippedRows,
        ranges: parsed.ranges,
        scaleX: 1,
        scaleY: 1
      };
      nextId += 1;
      datasets.push(dataset);
      added.push(dataset);
    } catch (error) {
      failures.push(`${file.name}: ${error.message}`);
    }
  }

  render();
  const messages = [];
  if (added.length > 0) {
    messages.push(`${added.length} file${added.length === 1 ? "" : "s"} added.`);
  }

  const rowWarning = added.reduce((sum, dataset) => sum + dataset.skippedRows, 0);
  if (rowWarning > 0) {
    messages.push(`Skipped ${rowWarning} row${rowWarning === 1 ? "" : "s"} with invalid X or Y values.`);
  }

  const flatYFiles = added.filter((dataset) => dataset.ranges.minY === dataset.ranges.maxY);
  if (flatYFiles.length > 0) {
    messages.push(
      flatYFiles
        .map(
          (dataset) =>
            `${dataset.name}: myData3 is constant at ${formatNumber(dataset.ranges.minY)}; its curve will be flat. Check the CSV column if you expected varying Y values.`
        )
        .join(" ")
    );
  }

  messages.push(...failures);
  setStatus(
    messages.join(" "),
    added.length === 0 ? "error" : flatYFiles.length > 0 ? "warning" : "success"
  );
}

function normalize(value, minimum, maximum) {
  if (minimum === maximum) {
    return 50;
  }
  return ((value - minimum) / (maximum - minimum)) * 100;
}

function getTransformedPoints(dataset) {
  const bounds = dataset.points.reduce(
    (current, point) => ({
      minX: Math.min(current.minX, point.x),
      maxX: Math.max(current.maxX, point.x),
      minY: Math.min(current.minY, point.y),
      maxY: Math.max(current.maxY, point.y)
    }),
    { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }
  );

  return dataset.points.map((point) => ({
    x: (normalizeToggle.checked ? normalize(point.x, bounds.minX, bounds.maxX) : point.x) * dataset.scaleX,
    y: (normalizeToggle.checked ? normalize(point.y, bounds.minY, bounds.maxY) : point.y) * dataset.scaleY
  }));
}

function getBounds(series) {
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const item of series) {
    for (const point of item.points) {
      bounds.minX = Math.min(bounds.minX, point.x);
      bounds.maxX = Math.max(bounds.maxX, point.x);
      bounds.minY = Math.min(bounds.minY, point.y);
      bounds.maxY = Math.max(bounds.maxY, point.y);
    }
  }

  const xPadding = (bounds.maxX - bounds.minX) * 0.05 || Math.abs(bounds.minX) * 0.05 || 0.05;
  const yPadding = (bounds.maxY - bounds.minY) * 0.05 || Math.abs(bounds.minY) * 0.05 || 0.05;
  bounds.minX -= xPadding;
  bounds.maxX += xPadding;
  bounds.minY -= yPadding;
  bounds.maxY += yPadding;
  return bounds;
}

function niceStep(range, tickCount = 5) {
  const roughStep = range / tickCount;
  const power = 10 ** Math.floor(Math.log10(roughStep));
  const normalized = roughStep / power;
  const multiplier = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return multiplier * power;
}

function getTicks(minimum, maximum) {
  const step = niceStep(maximum - minimum);
  const first = Math.ceil(minimum / step) * step;
  const ticks = [];
  for (let value = first; value <= maximum + step * 1e-9; value += step) {
    ticks.push(Number(value.toPrecision(12)));
  }
  return ticks;
}

function formatNumber(value) {
  if (Object.is(value, -0) || value === 0) {
    return "0";
  }
  const absolute = Math.abs(value);
  if (absolute >= 1e6 || absolute < 0.001) {
    return value.toExponential(1);
  }
  return Number(value.toPrecision(4)).toString();
}

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  return element;
}

function drawChart(series) {
  chart.replaceChildren();
  chartEmpty.hidden = true;
  chart.removeAttribute("hidden");

  const plot = {
    left: 68,
    right: 18,
    top: 18,
    bottom: 58,
    width: chart.clientWidth || 960,
    height: chart.clientHeight || 440
  };
  chart.setAttribute("viewBox", `0 0 ${plot.width} ${plot.height}`);
  const plotWidth = plot.width - plot.left - plot.right;
  const plotHeight = plot.height - plot.top - plot.bottom;
  const bounds = getBounds(series);
  const x = (value) => plot.left + ((value - bounds.minX) / (bounds.maxX - bounds.minX)) * plotWidth;
  const y = (value) => plot.top + ((bounds.maxY - value) / (bounds.maxY - bounds.minY)) * plotHeight;

  for (const tick of getTicks(bounds.minX, bounds.maxX)) {
    const tickX = x(tick);
    chart.append(
      svgElement("line", { x1: tickX, y1: plot.top, x2: tickX, y2: plot.height - plot.bottom, class: "grid-line" }),
      svgElement("text", {
        x: tickX,
        y: plot.height - plot.bottom + 21,
        class: "tick-label",
        "text-anchor": "middle"
      })
    );
    chart.lastChild.textContent = formatNumber(tick);
  }

  for (const tick of getTicks(bounds.minY, bounds.maxY)) {
    const tickY = y(tick);
    chart.append(
      svgElement("line", { x1: plot.left, y1: tickY, x2: plot.width - plot.right, y2: tickY, class: "grid-line" }),
      svgElement("text", {
        x: plot.left - 10,
        y: tickY + 4,
        class: "tick-label",
        "text-anchor": "end"
      })
    );
    chart.lastChild.textContent = formatNumber(tick);
  }

  chart.append(
    svgElement("line", {
      x1: plot.left,
      y1: plot.top,
      x2: plot.left,
      y2: plot.height - plot.bottom,
      class: "axis-line"
    }),
    svgElement("line", {
      x1: plot.left,
      y1: plot.height - plot.bottom,
      x2: plot.width - plot.right,
      y2: plot.height - plot.bottom,
      class: "axis-line"
    })
  );

  const xLabel = svgElement("text", {
    x: plot.left + plotWidth / 2,
    y: plot.height - 14,
    class: "axis-label",
    "text-anchor": "middle"
  });
  xLabel.textContent = `myData2${normalizeToggle.checked ? " (normalized 0–100)" : ""}`;
  const yLabel = svgElement("text", {
    x: 17,
    y: plot.top + plotHeight / 2,
    class: "axis-label",
    "text-anchor": "middle",
    transform: `rotate(-90 17 ${plot.top + plotHeight / 2})`
  });
  yLabel.textContent = `myData3${normalizeToggle.checked ? " (normalized 0–100)" : ""}`;
  chart.append(xLabel, yLabel);

  for (const item of series) {
    const points = item.points.map((point) => `${x(point.x)},${y(point.y)}`).join(" ");
    chart.append(svgElement("polyline", {
      points,
      class: "series-line",
      stroke: item.dataset.color,
      "aria-label": item.dataset.name
    }));
  }

  chart.setAttribute(
    "aria-label",
    `XY chart comparing ${series.length} ${series.length === 1 ? "file" : "files"}: myData3 versus myData2`
  );
}

function renderFiles() {
  fileList.replaceChildren();

  datasets.forEach((dataset, index) => {
    const item = document.createElement("li");
    item.className = "file-card";

    const top = document.createElement("div");
    top.className = "file-card-top";
    const color = document.createElement("span");
    color.className = "file-color";
    color.style.backgroundColor = dataset.color;
    color.setAttribute("aria-hidden", "true");
    const name = document.createElement("span");
    name.className = "file-name";
    name.textContent = dataset.name;
    const remove = document.createElement("button");
    remove.className = "remove-button";
    remove.type = "button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Remove ${dataset.name}`);
    remove.addEventListener("click", () => {
      datasets = datasets.filter((entry) => entry.id !== dataset.id);
      render();
    });
    top.append(color, name, remove);

    const scales = document.createElement("div");
    scales.className = "scale-controls";
    for (const axis of ["X", "Y"]) {
      const label = document.createElement("label");
      label.className = "scale-control";
      label.append(document.createTextNode(`${axis} ×`));
      const input = document.createElement("input");
      input.type = "number";
      input.step = "any";
      input.value = String(axis === "X" ? dataset.scaleX : dataset.scaleY);
      input.setAttribute("aria-label", `${dataset.name} ${axis} scale multiplier`);
      input.addEventListener("input", () => {
        const value = input.value.trim() === "" ? NaN : Number(input.value);
        if (!Number.isFinite(value)) {
          input.setAttribute("aria-invalid", "true");
          return;
        }
        input.removeAttribute("aria-invalid");
        if (axis === "X") {
          dataset.scaleX = value;
        } else {
          dataset.scaleY = value;
        }
        renderChart();
      });
      label.append(input);
      scales.append(label);
    }

    item.append(top, scales);
    fileList.append(item);
  });

  const count = datasets.length;
  fileCount.textContent = `${count} file${count === 1 ? "" : "s"}`;
  clearButton.disabled = count === 0;
}

function renderChart() {
  if (datasets.length === 0) {
    chart.replaceChildren();
    chart.setAttribute("hidden", "");
    chartEmpty.hidden = false;
    legend.replaceChildren();
    pointCount.textContent = "No data yet";
    return;
  }

  const series = datasets.map((dataset) => ({
    dataset,
    points: getTransformedPoints(dataset)
  }));
  const totalPoints = series.reduce((sum, item) => sum + item.points.length, 0);
  pointCount.textContent = `${totalPoints.toLocaleString()} points`;
  drawChart(series);
  legend.replaceChildren();

  for (const dataset of datasets) {
    const item = document.createElement("span");
    item.className = "legend-item";
    const swatch = document.createElement("span");
    swatch.className = "file-color";
    swatch.style.backgroundColor = dataset.color;
    swatch.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = dataset.name;
    item.append(swatch, label);
    legend.append(item);
  }
}

function render() {
  renderFiles();
  renderChart();
}

setTheme(document.documentElement.dataset.theme === "dark");

themeToggle.addEventListener("click", () => {
  themeWasManuallyChanged = true;
  setTheme(themeToggle.getAttribute("aria-checked") !== "true");
});

colorSchemePreference?.addEventListener?.("change", (event) => {
  if (!themeWasManuallyChanged) {
    setTheme(event.matches);
  }
});

fileInput.addEventListener("change", (event) => {
  addFiles(event.target.files);
  fileInput.value = "";
});

normalizeToggle.addEventListener("change", () => {
  renderChart();
});

window.addEventListener("resize", () => {
  if (datasets.length > 0) {
    renderChart();
  }
});

clearButton.addEventListener("click", () => {
  datasets = [];
  render();
  setStatus("Choose CSV files to start plotting.");
});

dropzone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    fileInput.click();
  }
});

for (const eventName of ["dragenter", "dragover"]) {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.add("is-dragging");
  });
}

for (const eventName of ["dragleave", "drop"]) {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.remove("is-dragging");
  });
}

dropzone.addEventListener("drop", (event) => {
  addFiles(event.dataTransfer.files);
});
