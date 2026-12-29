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
const MAX_FILE_SIZE = 30 * 1024 * 1024;
const MAX_CSV_SIZE = 10 * 1024 * 1024;
const MAX_ARCHIVE_UNCOMPRESSED_SIZE = 50 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 2048;
const MAX_ARCHIVE_ENTRY_SIZE = 10 * 1024 * 1024;
const SVG_NS = "http://www.w3.org/2000/svg";
const UTF8 = new TextDecoder();
const UTF8_FATAL = new TextDecoder("utf-8", { fatal: true });
const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let remainder = value;
  for (let bit = 0; bit < 8; bit += 1) {
    remainder = (remainder & 1) !== 0 ? (remainder >>> 1) ^ 0xedb88320 : remainder >>> 1;
  }
  return remainder >>> 0;
});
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

function parseTable(records) {
  let xIndex;
  let yIndex;

  const header = records[0]?.map((column) => String(column ?? "").trim());
  xIndex = header?.indexOf("myData1") ?? -1;
  yIndex = header?.indexOf("myData2") ?? -1;

  if (xIndex === -1 || yIndex === -1) {
    throw new Error("Required columns myData1 and myData2 were not found in the data.");
  }

  const points = [];
  let skippedRows = 0;

  for (const row of records.slice(1)) {
    const rawX = row[xIndex];
    const rawY = row[yIndex];
    const xText = typeof rawX === "string" ? rawX.trim() : rawX;
    const yText = typeof rawY === "string" ? rawY.trim() : rawY;
    const x = xText === "" || xText == null ? NaN : Number(xText);
    const y = yText === "" || yText == null ? NaN : Number(yText);

    if (Number.isFinite(x) && Number.isFinite(y)) {
      points.push({ x, y });
    } else {
      skippedRows += 1;
    }
  }

  if (points.length === 0) {
    throw new Error("No rows with valid numeric myData1 and myData2 values were found.");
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

function parseCsv(text) {
  const cleanText = text.replace(/^\uFEFF/, "");
  let lastError;

  for (const delimiter of [",", ";", "\t"]) {
    const records = parseRecords(cleanText, delimiter);
    const header = records[0]?.map((column) => column.trim());
    if (header?.includes("myData1") && header.includes("myData2")) {
      return parseTable(records);
    }
  }

  try {
    return parseTable(parseRecords(cleanText, ","));
  } catch (error) {
    lastError = error;
  }
  throw lastError;
}

function localNameElements(parent, localName) {
  return Array.from(parent.getElementsByTagNameNS("*", localName));
}

function parseXml(bytes, description) {
  const xml = new DOMParser().parseFromString(UTF8_FATAL.decode(bytes), "application/xml");
  if (xml.getElementsByTagName("parsererror").length > 0) {
    throw new Error(`The ${description} XML is malformed.`);
  }
  return xml;
}

function resolveArchivePath(basePath, target) {
  const parts = (target.startsWith("/") ? target.slice(1) : `${basePath}/${target}`)
    .split("/")
    .reduce((result, part) => {
      if (part === "" || part === ".") {
        return result;
      }
      if (part === "..") {
        result.pop();
      } else {
        result.push(part);
      }
      return result;
    }, []);
  return parts.join("/");
}

function columnIndex(cellReference) {
  const letters = /^[A-Z]+/i.exec(cellReference)?.[0];
  if (!letters) {
    throw new Error("The workbook contains a cell with an invalid reference.");
  }
  return [...letters.toUpperCase()].reduce((column, letter) => column * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

function crc32(bytes) {
  let checksum = 0xffffffff;
  for (const byte of bytes) {
    checksum = (checksum >>> 8) ^ CRC32_TABLE[(checksum ^ byte) & 0xff];
  }
  return (checksum ^ 0xffffffff) >>> 0;
}

async function parseExcelWorkbook(file) {
  const entries = await readZipArchive(new Uint8Array(await file.arrayBuffer()));
  const workbookEntry = entries.get("xl/workbook.xml");
  const relationshipEntry = entries.get("xl/_rels/workbook.xml.rels");
  if (!workbookEntry || !relationshipEntry) {
    throw new Error("This is not a supported Excel workbook.");
  }

  const workbook = parseXml(await readZipEntry(workbookEntry), "workbook");
  const relationships = parseXml(await readZipEntry(relationshipEntry), "workbook relationship");
  const firstSheet = localNameElements(workbook, "sheet")[0];
  const relationshipId = firstSheet?.getAttributeNS(
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "id"
  );
  const sheetRelationship = localNameElements(relationships, "Relationship").find(
    (relationship) => relationship.getAttribute("Id") === relationshipId
  );
  const sheetPath = sheetRelationship
    ? resolveArchivePath("xl", sheetRelationship.getAttribute("Target"))
    : "";
  const worksheetEntry = entries.get(sheetPath);
  if (!worksheetEntry) {
    throw new Error("The first worksheet could not be found in the workbook.");
  }

  const sharedStringsEntry = entries.get("xl/sharedStrings.xml");
  const sharedStrings = sharedStringsEntry
    ? localNameElements(parseXml(await readZipEntry(sharedStringsEntry), "shared strings"), "si").map(
        (item) => localNameElements(item, "t").map((text) => text.textContent).join("")
      )
    : [];
  const worksheet = parseXml(await readZipEntry(worksheetEntry), "worksheet");
  const rows = [];

  let nextRowIndex = 0;
  for (const rowElement of localNameElements(worksheet, "row")) {
    const rowReference = rowElement.getAttribute("r");
    const rowNumber = rowReference === null || rowReference === "" ? nextRowIndex + 1 : Number(rowReference);
    if (!Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > 100000) {
      throw new Error("The workbook has an invalid or excessively large row index.");
    }
    const rowIndex = rowNumber - 1;
    const row = rows[rowIndex] ?? (rows[rowIndex] = []);
    let nextColumnIndex = 0;
    for (const cell of localNameElements(rowElement, "c")) {
      const cellReference = cell.getAttribute("r");
      const index = cellReference === null || cellReference === "" ? nextColumnIndex : columnIndex(cellReference);
      if (!Number.isInteger(index) || index < 0 || index >= 16384) {
        throw new Error("The workbook contains a cell outside the supported column range.");
      }
      nextColumnIndex = index + 1;
      const valueElement = localNameElements(cell, "v")[0];
      let value = valueElement?.textContent ?? "";
      if (cell.getAttribute("t") === "s" && value !== "") {
        const sharedString = sharedStrings[Number(value)];
        if (sharedString === undefined) {
          throw new Error("The workbook references a missing shared string.");
        }
        value = sharedString;
      } else if (cell.getAttribute("t") === "inlineStr") {
        value = localNameElements(cell, "t").map((text) => text.textContent).join("");
      }
      row[index] = value;
    }
    nextRowIndex = rowIndex + 1;
  }

  return parseTable(rows);
}

function findZipDirectory(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minimumOffset = Math.max(0, bytes.length - 22 - 0xffff);
  let endOffset = -1;

  for (let offset = bytes.length - 22; offset >= minimumOffset; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) {
    throw new Error("The ZIP archive directory could not be found.");
  }

  const diskNumber = view.getUint16(endOffset + 4, true);
  const directoryDisk = view.getUint16(endOffset + 6, true);
  const diskEntryCount = view.getUint16(endOffset + 8, true);
  const entryCount = view.getUint16(endOffset + 10, true);
  const directorySize = view.getUint32(endOffset + 12, true);
  const directoryOffset = view.getUint32(endOffset + 16, true);
  const commentLength = view.getUint16(endOffset + 20, true);
  if (
    diskNumber !== 0 ||
    directoryDisk !== 0 ||
    diskEntryCount !== entryCount ||
    entryCount === 0xffff ||
    directorySize === 0xffffffff ||
    directoryOffset === 0xffffffff ||
    endOffset + 22 + commentLength > bytes.length
  ) {
    throw new Error("Multi-disk and ZIP64 archives are not supported.");
  }
  if (entryCount > MAX_ARCHIVE_ENTRIES || directoryOffset + directorySize > endOffset) {
    throw new Error("The ZIP archive is invalid or contains too many files.");
  }
  return { view, entryCount, directoryOffset, directorySize };
}

async function inflateRaw(data) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("This browser cannot open compressed archives. Try a current version of Chrome, Edge, Firefox, or Safari.");
  }

  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    length += value.length;
    if (length > MAX_ARCHIVE_ENTRY_SIZE) {
      await reader.cancel();
      throw new Error("A file inside the archive is larger than the 10 MB limit.");
    }
    chunks.push(value);
  }

  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

async function readZipEntry(entry) {
  const { bytes, view } = entry;
  const offset = entry.localHeaderOffset;
  if (offset + 30 > bytes.length || view.getUint32(offset, true) !== 0x04034b50) {
    throw new Error("A file inside the ZIP archive has an invalid header.");
  }
  const localMethod = view.getUint16(offset + 8, true);
  const fileNameLength = view.getUint16(offset + 26, true);
  const extraLength = view.getUint16(offset + 28, true);
  const dataOffset = offset + 30 + fileNameLength + extraLength;
  const dataEnd = dataOffset + entry.compressedSize;
  if (localMethod !== entry.method || dataEnd > bytes.length) {
    throw new Error("A file inside the ZIP archive is incomplete or has inconsistent metadata.");
  }

  const compressed = bytes.subarray(dataOffset, dataEnd);
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.uncompressedSize) {
      throw new Error("A stored file inside the ZIP archive has an invalid size.");
    }
    if (crc32(compressed) !== entry.crc32) {
      throw new Error("A file inside the ZIP archive failed its integrity check.");
    }
    return compressed;
  }
  const output = await inflateRaw(compressed);
  if (output.length !== entry.uncompressedSize || crc32(output) !== entry.crc32) {
    throw new Error("A file inside the ZIP archive failed its integrity check.");
  }
  return output;
}

async function readZipArchive(bytes) {
  const { view, entryCount, directoryOffset, directorySize } = findZipDirectory(bytes);
  const entries = new Map();
  let offset = directoryOffset;
  let totalUncompressedSize = 0;

  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > directoryOffset + directorySize || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("The ZIP archive contains an invalid file directory.");
    }
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const expectedCrc32 = view.getUint32(offset + 16, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const recordEnd = offset + 46 + nameLength + extraLength + commentLength;
    if (recordEnd > directoryOffset + directorySize) {
      throw new Error("The ZIP archive contains an incomplete file entry.");
    }
    if ((flags & 1) !== 0 || (method !== 0 && method !== 8)) {
      throw new Error("Encrypted ZIP files and unsupported compression methods are not supported.");
    }
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff ||
      uncompressedSize > MAX_ARCHIVE_ENTRY_SIZE
    ) {
      throw new Error("ZIP64 files and files larger than 10 MB are not supported.");
    }
    totalUncompressedSize += uncompressedSize;
    if (totalUncompressedSize > MAX_ARCHIVE_UNCOMPRESSED_SIZE) {
      throw new Error("The ZIP archive expands beyond the 50 MB limit.");
    }

    const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLength);
    const name = (flags & 0x800) !== 0 ? UTF8_FATAL.decode(nameBytes) : UTF8.decode(nameBytes);
    if (!name.endsWith("/")) {
      if (entries.has(name)) {
        throw new Error(`The ZIP archive has duplicate file names: ${name}`);
      }
      entries.set(name, {
        bytes,
        view,
        name,
        method,
        crc32: expectedCrc32,
        compressedSize,
        uncompressedSize,
        localHeaderOffset
      });
    }
    offset = recordEnd;
  }

  if (offset !== directoryOffset + directorySize) {
    throw new Error("The ZIP archive file directory has an invalid size.");
  }
  return entries;
}

async function parseZipCsv(file) {
  const entries = await readZipArchive(new Uint8Array(await file.arrayBuffer()));
  const matches = [...entries.values()].filter((entry) => entry.name.split("/").at(-1).toLowerCase() === "myset.csv");
  if (matches.length === 0) {
    throw new Error("No mySet.csv file was found inside this ZIP archive.");
  }
  if (matches.length > 1) {
    throw new Error("More than one mySet.csv file was found; please upload an archive with a single measurement set.");
  }
  const csvBytes = await readZipEntry(matches[0]);
  return parseCsv(UTF8_FATAL.decode(csvBytes));
}

async function parseUpload(file) {
  const extension = file.name.split(".").pop().toLowerCase();
  if (extension === "csv") {
    if (file.size > MAX_CSV_SIZE) {
      throw new Error("CSV files must be 10 MB or smaller.");
    }
    return parseCsv(await file.text());
  }
  if (extension === "zip") {
    return parseZipCsv(file);
  }
  if (extension === "xlsx" || extension === "xlsm") {
    return parseExcelWorkbook(file);
  }
  if (extension === "xls") {
    throw new Error("Legacy .xls workbooks are not supported. Save the file as .xlsx and try again.");
  }
  throw new Error("Choose a CSV, a ZIP containing mySet.csv, or an .xlsx/.xlsm workbook.");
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
      failures.push(`${file.name}: files must be 30 MB or smaller.`);
      continue;
    }

    try {
      const parsed = await parseUpload(file);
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
            `${dataset.name}: myData2 is constant at ${formatNumber(dataset.ranges.minY)}; its curve will be flat. Check the CSV column if you expected varying Y values.`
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
  xLabel.textContent = `myData1${normalizeToggle.checked ? " (normalized 0–100)" : ""}`;
  const yLabel = svgElement("text", {
    x: 17,
    y: plot.top + plotHeight / 2,
    class: "axis-label",
    "text-anchor": "middle",
    transform: `rotate(-90 17 ${plot.top + plotHeight / 2})`
  });
  yLabel.textContent = `myData2${normalizeToggle.checked ? " (normalized 0–100)" : ""}`;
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
    `XY chart comparing ${series.length} ${series.length === 1 ? "file" : "files"}: myData2 versus myData1`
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
