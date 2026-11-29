// Keeps the allocation as it was before each change, so an administrator can undo it.
const MAX_STEPS = 5;
const occupiesSeat = row => row.courseId && ["PROPOSED", "APPROVED"].includes(row.status);

// Call after validation and before changing db.allotments or the allocation status.
function rememberAllocation(db, label, by) {
  db.allocationHistory ||= [];
  db.allocationHistory.push({
    label, by, at: new Date().toISOString(),
    status: db.meta.allocationStatus,
    allotments: structuredClone(db.allotments)
  });
  db.allocationHistory = db.allocationHistory.slice(-MAX_STEPS);
}

function lastChange(db) {
  const history = db.allocationHistory || [];
  if (!history.length) return null;
  const { label, by, at } = history[history.length - 1];
  return { label, by, at, steps: history.length };
}

// Restores the previous allocation. Returns { undone } or { error } without changing anything.
function undoAllocation(db) {
  const history = db.allocationHistory || [];
  const entry = history[history.length - 1];
  if (!entry) return { error: "There is no allocation change to undo." };
  const seats = {};
  for (const row of entry.allotments) {
    if (!row.courseId) continue;
    const course = db.courses.find(item => item.id === row.courseId);
    if (!course) return { error: "Cannot undo: course " + row.courseId + " has since been removed." };
    if (occupiesSeat(row)) {
      seats[course.id] = (seats[course.id] || 0) + 1;
      if (seats[course.id] > course.capacity) {
        return { error: "Cannot undo: " + course.name + " no longer has enough seats. Increase its capacity first." };
      }
    }
  }
  history.pop();
  db.allotments = entry.allotments;
  db.meta.allocationStatus = entry.status;
  return { undone: entry.label };
}

// Keeps saved history valid when an administrator changes a course code.
function renameCourseInHistory(db, oldId, newId) {
  (db.allocationHistory || []).forEach(entry => entry.allotments.forEach(row => {
    if (row.courseId === oldId) row.courseId = newId;
  }));
}

module.exports = { rememberAllocation, lastChange, undoAllocation, renameCourseInHistory };
