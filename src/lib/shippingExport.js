// Shipping-company export: fills the courier's own Excel template
// (public/admin-app/shipping-template.xlsx) with the selected orders.
// The template is kept as-is (its dropdowns, City list and Sheet2); only data rows
// are added to Sheet1, as inline strings so phone numbers keep their leading 0.
//
// Sheet1 columns:
//   A Package_Serial · B Description · C Total_Weight · D Package_volume · E COD_Value
//   F Item_Special_Notes · G Customer_Name · H Mobile_No · I Street · J City
//   K Package_Ref. Number (blank) · L Merchant_Name · M Warehouse_Name · N HasPOD · O SellerName · P Post_Id

const TEMPLATE_URL = "/admin-app/shipping-template.xlsx";
const MERCHANT = "Scentorini";

// Our governorate names → the courier's City list (their spellings, exactly).
const CITY = {
  cairo: "CAIRO",
  giza: "GIZA",
  alexandria: "ALEXANDRIA",
  beheira: "BEHIRA",
  behira: "BEHIRA",
  qalyubia: "QALIUBIA",
  qaliubia: "QALIUBIA",
  gharbia: "GHARBIA",
  menofia: "MONOUFIA",
  monufia: "MONOUFIA",
  monoufia: "MONOUFIA",
  damietta: "DOMITTA",
  dakahlia: "DAKAHLIA",
  kafrelsheikh: "KAFR EL SHEIKH",
  matrouh: "MARSA MATROUH",
  marsamatrouh: "MARSA MATROUH",
  ismailia: "ISMAILIA",
  suez: "SUEZ",
  portsaid: "PORT SAID",
  alsharqia: "SHARKIA",
  sharqia: "SHARKIA",
  sharkia: "SHARKIA",
  fayoum: "FAYOUM",
  faiyum: "FAYOUM",
  benisuef: "BANI SWEIF",
  banisweif: "BANI SWEIF",
  minya: "MENIA",
  menia: "MENIA",
  asyute: "ASSIUT",
  asyut: "ASSIUT",
  assiut: "ASSIUT",
  sohag: "SOUHAGE",
  qena: "QENA",
  aswan: "ASWAN",
  luxor: "LOUXOR",
  redsea: "RED SEA",
  newvalley: "NEW VALLLEY",
  northsinai: "NOURTH SINAI",
  southsinai: "SOUTH SINAI",
};

export function courierCity(governorate) {
  const key = String(governorate || "").toLowerCase().replace(/[^a-z]/g, "");
  return CITY[key] || String(governorate || "").trim().toUpperCase();
}

export function cleanMobile(p) {
  let d = String(p || "")
    .replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c))
    .replace(/\D/g, "");
  if (d.startsWith("0020")) d = d.slice(4);
  if (d.startsWith("20") && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith("1")) d = "0" + d;
  return d || String(p || "").trim();
}

function itemText(item) {
  const title = String(item.title || "").trim();
  if (item.isBundle) return `${title} (${(item.components || []).map((c) => String(c.title || "").trim()).join(", ")})`;
  if (item.isCustomSet) return `${title} (${(item.selectedSamples || []).join(", ")})`;
  return `${title}${item.size ? ` ${item.size}` : ""} x${Number(item.quantity) || 1}`;
}

// How many physical pieces are in the box (bundle = its items).
function pieces(order) {
  return (order.items || []).reduce((n, it) => {
    if (it.isBundle) return n + Math.max(1, (it.components || []).length);
    return n + (Number(it.quantity) || 1);
  }, 0);
}

export function shippingRow(order, serial) {
  const isCod = String(order.paymentMethod || "COD").toUpperCase() === "COD";
  const notes = ["Fragile - perfume (glass)"];
  if (!isCod) notes.push(`PAID (${order.paymentMethod}) - do not collect`);
  return [
    serial, // A Package_Serial
    (order.items || []).map(itemText).join(" | ").slice(0, 500), // B Description
    "", // C Total_Weight
    pieces(order) > 4 ? "medium" : "Small", // D Package_volume
    isCod ? Math.round(Number(order.total) || 0) : 0, // E COD_Value
    notes.join(" · "), // F Item_Special_Notes
    String(order.customerName || "").trim(), // G Customer_Name
    cleanMobile(order.phoneNumber), // H Mobile_No
    String(order.address || "").replace(/\s+/g, " ").trim(), // I Street
    courierCity(order.governorate), // J City
    "", // K Package_Ref. Number (left empty on purpose)
    MERCHANT, // L Merchant_Name
    "", // M Warehouse_Name
    "", // N HasPOD
    MERCHANT, // O SellerName
    "", // P Post_Id
  ];
}

const COLS = "ABCDEFGHIJKLMNOP".split("");
const xmlText = (v) =>
  String(v ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

function rowXml(values, r) {
  const cells = values
    .map((v, i) => {
      if (v === "" || v === null || v === undefined) return "";
      const ref = `${COLS[i]}${r}`;
      if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlText(v)}</t></is></c>`;
    })
    .join("");
  return `<row r="${r}" spans="1:16">${cells}</row>`;
}

/** Builds the filled template and downloads it. Returns the number of rows written. */
export async function downloadShippingExcel(orders) {
  const { default: JSZip } = await import("jszip");
  const res = await fetch(TEMPLATE_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`Template not found (${res.status})`);
  const zip = await JSZip.loadAsync(await res.arrayBuffer());
  const path = "xl/worksheets/sheet1.xml";
  let xml = await zip.file(path).async("string");

  const rows = orders.map((o, i) => rowXml(shippingRow(o, i + 1), i + 2)).join("");
  xml = xml.replace("</sheetData>", `${rows}</sheetData>`);
  xml = xml.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:P${orders.length + 1}"/>`);
  zip.file(path, xml);

  const blob = await zip.generateAsync({
    type: "blob",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    compression: "DEFLATE",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Scentorini_Shipping_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return orders.length;
}
