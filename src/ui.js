// Small display helpers shared by all pages.
const STATUS_LABELS = {
  APPROVED: "Approved",
  PROPOSED: "Waiting for approval",
  REJECTED: "Not approved",
  UNALLOCATED: "No course yet",
  PENDING: "Waiting for review",
  PENDING_ADMIN_REVIEW: "Waiting for admin review",
  NOT_STARTED: "Not started",
  MANUAL_ADMIN_UPDATED: "Updated by admin",
  MANUAL_HOD_UPDATED: "Updated by HOD",
  ACTIVE: "Active"
};

// "PENDING_ADMIN_REVIEW" -> "Waiting for admin review"; unknown codes become plain words.
function readable(code) {
  const text = String(code || "");
  if (Object.prototype.hasOwnProperty.call(STATUS_LABELS, text)) return STATUS_LABELS[text];
  const words = text.replace(/_/g, " ").toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : "—";
}

const inIndia = (value, options) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", ...options }).format(value);

function friendlyDate(value) {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) ? inIndia(date, { dateStyle: "medium", timeStyle: "short" }) : "—";
}

function greeting(now = new Date()) {
  const hour = Number(inIndia(now, { hour: "numeric", hourCycle: "h23" }));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

function initials(name) {
  const words = String(name || "").split(/[\s.]+/).filter(Boolean);
  return words.slice(0, 2).map(word => word[0].toUpperCase()).join("") || "?";
}

module.exports = { readable, friendlyDate, greeting, initials };
