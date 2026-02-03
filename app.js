/* global supabase */

const SUPABASE_URL = "https://gfnhddfwewrnanptuzqk.supabase.co";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdmbmhkZGZ3ZXdybmFucHR1enFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzAxMDI4MjQsImV4cCI6MjA4NTY3ODgyNH0.cT5b1858jfpyw67yjkhq_baZSV_dLbeWzkQahSw0nws";
const ADMIN_TOKEN = "333333";

const client = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  realtime: { params: { eventsPerSecond: 10 } },
});

const CLIENT_ID_KEY = "break-input-client-id";
const ADMIN_TOKEN_KEY = "break-input-admin-token";

const clientId = (() => {
  const existing = localStorage.getItem(CLIENT_ID_KEY);
  if (existing) return existing;
  const fresh = `client_${crypto.randomUUID()}`;
  localStorage.setItem(CLIENT_ID_KEY, fresh);
  return fresh;
})();

let isAdmin = false;
let assignments = new Map();
let slots = [];
let agents = [];
let slotById = new Map();
const storedAdminToken = localStorage.getItem(ADMIN_TOKEN_KEY);
if (storedAdminToken && storedAdminToken === ADMIN_TOKEN) {
  isAdmin = true;
}

function parseTimePart(value) {
  if (!value) return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) return null;
  let h = Number(match[1]);
  const m = Number(match[2]);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  const mer = match[3] ? match[3].toUpperCase() : null;
  if (mer) {
    if (mer === "AM" && h === 12) h = 0;
    if (mer === "PM" && h !== 12) h += 12;
  }
  return h * 60 + m;
}

function toTime24(totalMinutes) {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h = String(Math.floor(normalized / 60)).padStart(2, "0");
  const m = String(normalized % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function toTimeAmPm(totalMinutes) {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hour24 = Math.floor(normalized / 60);
  const minute = String(normalized % 60).padStart(2, "0");
  const mer = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(hour12).padStart(2, "0")}:${minute} ${mer}`;
}

function timeToCycleMinutes(value) {
  const minutes = parseTimePart(value);
  if (minutes === null) return null;
  const hour24 = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const hour12 = hour24 % 12;
  return hour12 * 60 + minute;
}

function toTimeAmPmCycle(totalMinutes) {
  const cycleMinutes = ((totalMinutes % 720) + 720) % 720;
  const hourIndex = Math.floor(cycleMinutes / 60);
  const minute = String(cycleMinutes % 60).padStart(2, "0");
  const hour = hourIndex === 0 ? 12 : hourIndex;
  const mer = Math.floor(totalMinutes / 720) % 2 === 0 ? "AM" : "PM";
  return `${String(hour).padStart(2, "0")}:${minute} ${mer}`;
}

function normalizeRange(range) {
  if (!range) return "";
  const parts = range.split(" to ");
  if (parts.length !== 2) return range.trim();
  const start = parseTimePart(parts[0]);
  const end = parseTimePart(parts[1]);
  if (start === null || end === null) return range.trim();
  return `${toTime24(start)} to ${toTime24(end)}`;
}

function shiftRange(range, offsetMinutes) {
  if (!range) return "";
  const parts = range.split(" to ");
  if (parts.length !== 2) return range.trim();
  const start = parseTimePart(parts[0]);
  const end = parseTimePart(parts[1]);
  if (start === null || end === null) return range.trim();
  return `${toTime24(start + offsetMinutes)} to ${toTime24(end + offsetMinutes)}`;
}

function formatRangeWithWrap(range) {
  if (!range) return "";
  const parts = range.split(" to ");
  if (parts.length !== 2) return range.trim();
  const start = parseTimePart(parts[0]);
  const end = parseTimePart(parts[1]);
  if (start === null || end === null) return range.trim();
  let endAbs = end;
  if (endAbs < start) endAbs += 1440;
  return `${toTimeAmPm(start)} to ${toTimeAmPm(endAbs)}`;
}

function computeChronoRanges(slotRows, field) {
  let cycleOffset = 0;
  let lastStartCycle = null;
  return slotRows.map((slot) => {
    if (slot.is_divider) return { display: "", startAbs: null };
    const raw = slot[field] || "";
    const parts = raw.split(" to ");
    if (parts.length !== 2) {
      return { display: raw.trim(), startAbs: null };
    }
    const startCycle = timeToCycleMinutes(parts[0]);
    const endCycle = timeToCycleMinutes(parts[1]);
    if (startCycle === null || endCycle === null) {
      return { display: raw.trim(), startAbs: null };
    }
    if (lastStartCycle !== null && startCycle < lastStartCycle) {
      cycleOffset += 720;
    }
    const startAbs = cycleOffset + startCycle;
    let endAbs = cycleOffset + endCycle;
    if (endCycle < startCycle) endAbs += 720;
    lastStartCycle = startCycle;
    return {
      display: `${toTimeAmPmCycle(startAbs)} to ${toTimeAmPmCycle(endAbs)}`,
      startAbs,
    };
  });
}

function buildRangeList(startTime, endTime, stepMinutes) {
  const start = parseTimePart(startTime);
  const end = parseTimePart(endTime);
  if (start === null || end === null) return [];
  let endAbs = end;
  if (endAbs <= start) endAbs += 1440;
  const ranges = [];
  for (let t = start; t < endAbs; t += stepMinutes) {
    const next = Math.min(t + stepMinutes, endAbs);
    ranges.push(`${toTime24(t)} to ${toTime24(next)}`);
  }
  return ranges;
}

const BD_TIMES_RAW = buildRangeList("07:45", "06:30", 15);

const BD_TIMES = BD_TIMES_RAW.map(normalizeRange);
const SL_TIMES = BD_TIMES.map((range) => shiftRange(range, -30));

const breakBoardEl = document.getElementById("break-board");
const taskBoardEl = document.getElementById("task-board");
const connDot = document.getElementById("conn-dot");
const connText = document.getElementById("conn-text");
const refreshBtn = document.getElementById("refresh-btn");
const seedBtn = document.getElementById("seed-btn");
const adminToggle = document.getElementById("admin-toggle");
const adminTools = document.getElementById("admin-tools");
const resetBtn = document.getElementById("reset-btn");
const historySection = document.getElementById("history");
const historyRefreshBtn = document.getElementById("history-refresh");
const historyTable = document.getElementById("history-table");
const filledCountEl = document.getElementById("filled-count");
const openCountEl = document.getElementById("open-count");
const mineCountEl = document.getElementById("mine-count");
const dateLabelEl = document.getElementById("date-label");
const noticeEl = document.getElementById("notice");
const agentOptions = document.getElementById("agent-options");
const adminPanel = document.getElementById("admin-panel");
const agentNameInput = document.getElementById("agent-name-input");
const agentAddBtn = document.getElementById("agent-add");
const agentListEl = document.getElementById("agent-list");

let activeEdit = null;

function rebuildSlotMap() {
  slotById = new Map(slots.map((slot) => [slot.id, slot]));
}

function renderAgentOptions() {
  if (!agentOptions) return;
  agentOptions.innerHTML = "";
  agents.forEach((agent) => {
    const option = document.createElement("option");
    option.value = agent.name;
    agentOptions.appendChild(option);
  });
}

function buildSlotRecords() {
  const records = [];
  let rowIndex = 0;
  const maxRows = Math.max(SL_TIMES.length, BD_TIMES.length);

  for (let i = 0; i < maxRows; i += 1) {
    const slTime = SL_TIMES[i] || "";
    const bdTime = BD_TIMES[i] || "";
    records.push({
      section: "break",
      row_index: rowIndex,
      sl_time: slTime,
      bd_time: bdTime,
      blocked: false,
      is_divider: false,
    });
    records.push({
      section: "additional",
      row_index: rowIndex,
      sl_time: slTime,
      bd_time: bdTime,
      blocked: false,
      is_divider: false,
    });
    rowIndex += 1;
  }

  return records;
}

async function ensureSlots() {
  const { data, error } = await client.from("break_slots").select("*");
  if (error) {
    console.error(error);
    setNotice(
      "error",
      "Could not load slots. Check your Supabase schema and reload the page."
    );
    return;
  }

  if (data.length === 0) {
    if (isAdmin) {
      await seedSlots();
    } else {
      setNotice("error", "No slots found. Ask admin to seed.");
    }
  } else {
    slots = data;
    rebuildSlotMap();
  }
}

function slotKey(slotId, columnIndex) {
  return `${slotId}:${columnIndex}`;
}

function renderBoard() {
  const grouped = new Map();
  slots.forEach((slot) => {
    if (!grouped.has(slot.section)) grouped.set(slot.section, []);
    grouped.get(slot.section).push(slot);
  });

  const breakSlots = grouped.get("break") || [];
  const taskSlots = grouped.get("additional") || [];

  breakSlots.sort((a, b) => a.row_index - b.row_index);
  taskSlots.sort((a, b) => a.row_index - b.row_index);

  breakBoardEl.innerHTML = "";
  taskBoardEl.innerHTML = "";
  breakBoardEl.appendChild(renderTable(breakSlots));
  taskBoardEl.appendChild(renderTable(taskSlots));
}

function renderTable(slotRows) {
  const table = document.createElement("table");
  table.className = "grid";

  const thead = document.createElement("thead");
  thead.innerHTML = `
    <tr>
      <th>Sri Lanka</th>
      <th>Bangladesh</th>
      <th>Agent 1</th>
      <th>Agent 2</th>
      <th>Agent 3</th>
    </tr>
  `;
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  const slDisplay = computeChronoRanges(slotRows, "sl_time");
  const bdDisplay = computeChronoRanges(slotRows, "bd_time");
  let highlightStartAbs = null;
  bdDisplay.forEach((entry) => {
    if (!entry || highlightStartAbs !== null) return;
    if (entry.display && entry.display.startsWith("11:30 AM")) {
      highlightStartAbs = entry.startAbs;
    }
  });
  if (slotRows.length === 0) {
    const emptyRow = document.createElement("tr");
    emptyRow.className = "empty-row";
    emptyRow.innerHTML = `<td colspan="5">No slots found. Click "Seed Slots".</td>`;
    tbody.appendChild(emptyRow);
  }

  slotRows.forEach((slot, index) => {
    if (slot.is_divider) {
      const divider = document.createElement("tr");
      divider.className = "divider-row";
      divider.innerHTML = `<td colspan="5">${slot.sl_time}</td>`;
      tbody.appendChild(divider);
      return;
    }

    const row = document.createElement("tr");
    if (slot.blocked) {
      row.classList.add("blocked-row");
    }
    const slCell = document.createElement("td");
    slCell.className = "slot";
    const slText = document.createElement("span");
    slText.className = "time-text";
    const slValue = slDisplay[index] ? slDisplay[index].display : slot.sl_time;
    slText.textContent = slValue;
    const bdMeta = bdDisplay[index];
    if (highlightStartAbs !== null && bdMeta && bdMeta.startAbs !== null) {
      if (bdMeta.startAbs >= highlightStartAbs) {
        slCell.classList.add("highlight");
      }
    }
    slCell.appendChild(slText);
    const lockBtn = document.createElement("button");
    lockBtn.type = "button";
    lockBtn.className = "lock-btn";
    lockBtn.textContent = slot.blocked ? "Unblock" : "Block";
    if (isAdmin) {
      lockBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleSlotBlock(slot);
      });
    } else {
      lockBtn.disabled = true;
      lockBtn.title = "Admin only";
      lockBtn.classList.add("lock-btn-disabled");
    }
    slCell.appendChild(lockBtn);
    row.appendChild(slCell);

    const bdCell = document.createElement("td");
    bdCell.className = "slot alt";
    const bdValue = bdDisplay[index] ? bdDisplay[index].display : slot.bd_time;
    bdCell.textContent = bdValue;
    if (highlightStartAbs !== null && bdMeta && bdMeta.startAbs !== null) {
      if (bdMeta.startAbs >= highlightStartAbs) {
        bdCell.classList.add("highlight");
      }
    }
    row.appendChild(bdCell);

    [1, 2, 3].forEach((columnIndex) => {
      const cell = document.createElement("td");
      cell.className = "cell empty";
      cell.dataset.slotId = slot.id;
      cell.dataset.columnIndex = String(columnIndex);
      cell.addEventListener("click", handleCellClick);
      row.appendChild(cell);
    });

    tbody.appendChild(row);
  });

  table.appendChild(tbody);
  return table;
}

function updateCellDisplay(cell, assignment) {
  cell.classList.remove("empty", "mine", "taken", "blocked");
  cell.innerHTML = "";

  const slot = slotById.get(cell.dataset.slotId);
  if (slot && slot.blocked) {
    cell.classList.add("blocked");
    cell.textContent = "Blocked";
    return;
  }

  if (!assignment) {
    cell.classList.add("empty");
    return;
  }

  const nameEl = document.createElement("div");
  nameEl.className = "name";
  nameEl.textContent = assignment.agent_name;
  cell.appendChild(nameEl);

  if (assignment.owner_key === clientId) {
    cell.classList.add("mine");
  } else {
    cell.classList.add("taken");
  }
}

function renderAssignments() {
  const cells = document.querySelectorAll(".cell");
  cells.forEach((cell) => {
    const key = slotKey(cell.dataset.slotId, cell.dataset.columnIndex);
    updateCellDisplay(cell, assignments.get(key));
  });
  updateOverview();
}

async function loadAssignments() {
  const { data, error } = await client.from("break_assignments").select("*");
  if (error) {
    console.error(error);
    return;
  }

  assignments = new Map();
  data.forEach((row) => {
    assignments.set(slotKey(row.slot_id, row.column_index), row);
  });
  renderAssignments();
}

async function handleCellClick(event) {
  const cell = event.currentTarget;
  const slotId = cell.dataset.slotId;
  const columnIndex = Number(cell.dataset.columnIndex);
  const key = slotKey(slotId, columnIndex);
  const current = assignments.get(key);
  const slot = slotById.get(slotId);

  if (slot && slot.blocked) {
    setNotice("error", "This time slot is blocked.");
    return;
  }

  if (current && current.owner_key !== clientId && !isAdmin) {
    alert("This slot is already taken.");
    return;
  }
  if (agents.length === 0) {
    setNotice("error", "No agents available. Ask admin to add agents.");
    return;
  }
  openInlineSelect({
    cell,
    slotId,
    columnIndex,
    current,
  });
}

async function upsertAssignment(slotId, columnIndex, name, current) {
  if (current && current.agent_name === name) return;

  const payload = {
    slot_id: slotId,
    column_index: columnIndex,
    agent_name: name,
    owner_key: clientId,
  };

  const { data, error } = await client
    .from("break_assignments")
    .upsert(payload, { onConflict: "slot_id,column_index" })
    .select()
    .single();

  if (error) {
    console.error(error);
    alert("Failed to save. Please retry.");
    return;
  }

  if (data) {
    assignments.set(slotKey(data.slot_id, data.column_index), data);
    renderAssignments();
  }
}

async function clearAssignment(current) {
  const { error } = await client.from("break_assignments").delete().eq("id", current.id);
  if (error) {
    console.error(error);
    alert("Failed to clear. Please retry.");
    return;
  }
  assignments.delete(slotKey(current.slot_id, current.column_index));
  renderAssignments();
}

function updateOverview() {
  const breakSlotIds = new Set(
    slots.filter((slot) => slot.section === "break" && !slot.is_divider).map((slot) => slot.id)
  );
  const adhocSlotIds = new Set(
    slots.filter((slot) => slot.section === "additional" && !slot.is_divider).map((slot) => slot.id)
  );
  let filled = 0;
  let adhocCount = 0;
  assignments.forEach((assignment) => {
    if (breakSlotIds.has(assignment.slot_id)) {
      filled += 1;
    }
    if (adhocSlotIds.has(assignment.slot_id)) {
      adhocCount += 1;
    }
  });

  const totalBreakSlots = breakSlotIds.size * 3;
  const open = Math.max(totalBreakSlots - filled, 0);

  filledCountEl.textContent = String(filled);
  openCountEl.textContent = String(open);
  mineCountEl.textContent = String(adhocCount);
}

function setNotice(type, message) {
  if (!message) {
    noticeEl.classList.add("hidden");
    noticeEl.textContent = "";
    noticeEl.classList.remove("error");
    return;
  }

  noticeEl.textContent = message;
  noticeEl.classList.toggle("error", type === "error");
  noticeEl.classList.remove("hidden");
}

async function seedSlots() {
  if (!isAdmin) {
    alert("Admin only.");
    return;
  }
  const ok = confirm(
    "This will replace all slots and clear existing assignments. Continue?"
  );
  if (!ok) return;

  await client.from("break_slots").delete().neq("id", "00000000-0000-0000-0000-000000000000");
  const seed = buildSlotRecords();
  const { error: seedError } = await client
    .from("break_slots")
    .upsert(seed, { onConflict: "section,row_index" });
  if (seedError) {
    console.error(seedError);
    setNotice(
      "error",
      "Seeding failed. Run the latest supabase_schema.sql and reload."
    );
    return;
  }
  setNotice("info", "Slots seeded. Refreshing board...");
  const { data } = await client.from("break_slots").select("*");
  slots = data || [];
  rebuildSlotMap();
  renderBoard();
  await loadAssignments();
  setNotice("", "");
}

function openInlineSelect({ cell, slotId, columnIndex, current }) {
  if (cell.querySelector("select")) return;
  activeEdit = { cell, slotId, columnIndex, current };

  const select = document.createElement("select");
  select.className = "agent-select";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select agent";
  placeholder.disabled = true;
  select.appendChild(placeholder);

  if (current) {
    const clearOption = document.createElement("option");
    clearOption.value = "__clear__";
    clearOption.textContent = "Clear assignment";
    select.appendChild(clearOption);
  }

  const currentName = current ? current.agent_name : "";
  const hasCurrent = currentName
    ? agents.some((agent) => agent.name === currentName)
    : false;
  if (currentName && !hasCurrent) {
    const option = document.createElement("option");
    option.value = currentName;
    option.textContent = `${currentName} (removed)`;
    select.appendChild(option);
  }

  agents.forEach((agent) => {
    const option = document.createElement("option");
    option.value = agent.name;
    option.textContent = agent.name;
    select.appendChild(option);
  });

  select.value = current ? current.agent_name : "";
  if (!select.value) {
    select.value = "";
  }

  cell.innerHTML = "";
  cell.appendChild(select);
  select.focus();

  const cleanup = () => {
    activeEdit = null;
    renderAssignments();
  };

  select.addEventListener("change", async () => {
    const value = select.value;
    if (value === "__clear__") {
      if (current) {
        await clearAssignment(current);
      }
      cleanup();
      return;
    }
    if (value === "") {
      cleanup();
      return;
    }
    await upsertAssignment(slotId, columnIndex, value, current);
    cleanup();
  });

  select.addEventListener("blur", () => {
    cleanup();
  });
}

function setConnectionStatus(ok, text) {
  connDot.classList.toggle("ok", ok);
  connDot.classList.toggle("warn", !ok);
  connText.textContent = text;
}

async function loadAgents() {
  const { data, error } = await client.from("agents").select("*").order("name");
  if (error) {
    console.error(error);
    if (isAdmin) {
      setNotice("error", "Could not load agents. Check Supabase schema.");
    }
    return;
  }
  agents = data || [];
  renderAgentOptions();
  renderAgentList();
}

function renderAgentList() {
  if (!agentListEl) return;
  agentListEl.innerHTML = "";

  if (agents.length === 0) {
    const empty = document.createElement("div");
    empty.className = "agent-empty";
    empty.textContent = "No agents yet. Add the first agent.";
    agentListEl.appendChild(empty);
    return;
  }

  agents.forEach((agent) => {
    const row = document.createElement("div");
    row.className = "agent-row";
    row.innerHTML = `
      <span class="agent-name">${agent.name}</span>
      <button class="btn btn-ghost" data-agent-id="${agent.id}">Remove</button>
    `;
    const btn = row.querySelector("button");
    btn.addEventListener("click", async () => {
      if (!isAdmin) return;
      const ok = confirm(`Remove ${agent.name}?`);
      if (!ok) return;
      const { error } = await client.from("agents").delete().eq("id", agent.id);
      if (error) {
        console.error(error);
        setNotice("error", "Failed to remove agent.");
        return;
      }
      await loadAgents();
    });
    agentListEl.appendChild(row);
  });
}

if (agentAddBtn) {
  agentAddBtn.addEventListener("click", async () => {
    if (!isAdmin) return;
    const name = agentNameInput.value.trim();
    if (!name) return;
    const exists = agents.some(
      (agent) => agent.name.toLowerCase() === name.toLowerCase()
    );
    if (exists) {
      setNotice("error", "Agent already exists.");
      return;
    }
    const { error } = await client.from("agents").insert({ name });
    if (error) {
      console.error(error);
      setNotice("error", "Failed to add agent.");
      return;
    }
    agentNameInput.value = "";
    await loadAgents();
  });
}

if (agentNameInput) {
  agentNameInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (agentAddBtn) agentAddBtn.click();
    }
  });
}

async function toggleSlotBlock(slot) {
  if (!isAdmin) return;
  const next = !slot.blocked;
  if (next) {
    await client.from("break_assignments").delete().eq("slot_id", slot.id);
    assignments.forEach((value, key) => {
      if (value.slot_id === slot.id) {
        assignments.delete(key);
      }
    });
  }
  const { data, error } = await client
    .from("break_slots")
    .update({ blocked: next })
    .eq("id", slot.id)
    .select()
    .single();
  if (error) {
    console.error(error);
    setNotice("error", "Failed to update block.");
    return;
  }
  slots = slots.map((item) => (item.id === data.id ? data : item));
  rebuildSlotMap();
  renderBoard();
  renderAssignments();
}

async function subscribe() {
  const channel = client
    .channel("break-assignments")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "break_assignments" },
      (payload) => {
        if (payload.eventType === "DELETE") {
          const key = slotKey(payload.old.slot_id, payload.old.column_index);
          assignments.delete(key);
        } else {
          const row = payload.new;
          assignments.set(slotKey(row.slot_id, row.column_index), row);
        }
        renderAssignments();
      }
    )
    .subscribe((status) => {
      if (status === "SUBSCRIBED") {
        setConnectionStatus(true, "Live");
      } else {
        setConnectionStatus(false, status);
      }
    });

  const slotChannel = client
    .channel("break-slots")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "break_slots" },
      (payload) => {
        if (payload.eventType === "DELETE") {
          slots = slots.filter((slot) => slot.id !== payload.old.id);
        } else {
          const incoming = payload.new;
          const exists = slots.some((slot) => slot.id === incoming.id);
          slots = exists
            ? slots.map((slot) => (slot.id === incoming.id ? incoming : slot))
            : [...slots, incoming];
        }
        rebuildSlotMap();
        renderBoard();
        renderAssignments();
      }
    )
    .subscribe();

  return { channel, slotChannel };
}

async function loadHistory() {
  const { data, error } = await client
    .from("break_events")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) {
    console.error(error);
    return;
  }

  const table = document.createElement("table");
  table.innerHTML = `
    <thead>
      <tr>
        <th>Time</th>
        <th>Section</th>
        <th>Sri Lanka</th>
        <th>Bangladesh</th>
        <th>Column</th>
        <th>Action</th>
        <th>Name</th>
        <th>Owner</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;
  const tbody = table.querySelector("tbody");
  data.forEach((row) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${new Date(row.created_at).toLocaleString()}</td>
      <td>${row.section || ""}</td>
      <td>${formatRangeWithWrap(row.sl_time || "")}</td>
      <td>${formatRangeWithWrap(row.bd_time || "")}</td>
      <td>${row.column_index}</td>
      <td>${row.action}</td>
      <td>${row.agent_name || ""}</td>
      <td>${row.owner_key || ""}</td>
    `;
    tbody.appendChild(tr);
  });

  historyTable.innerHTML = "";
  historyTable.appendChild(table);
}

function updateAdminUI() {
  if (adminTools) adminTools.classList.toggle("hidden", !isAdmin);
  if (historySection) historySection.classList.toggle("hidden", !isAdmin);
  if (adminPanel) adminPanel.classList.toggle("hidden", !isAdmin);
  if (seedBtn) seedBtn.classList.toggle("hidden", !isAdmin);
  adminToggle.textContent = isAdmin ? "Exit Admin View" : "Admin View";
  if (isAdmin) {
    loadHistory();
    loadAgents();
  }
  if (slots.length > 0) {
    renderBoard();
    renderAssignments();
  }
}

adminToggle.addEventListener("click", () => {
  if (!isAdmin) {
    const token = prompt("Admin token");
    if (!token) return;
    if (token.trim() !== ADMIN_TOKEN) {
      alert("Invalid token.");
      return;
    }
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
    isAdmin = true;
  } else {
    isAdmin = false;
    localStorage.removeItem(ADMIN_TOKEN_KEY);
  }
  updateAdminUI();
});

resetBtn.addEventListener("click", async () => {
  if (!isAdmin) return;
  const ok = confirm("Clear all assignments?");
  if (!ok) return;
  const { error } = await client
    .from("break_assignments")
    .delete()
    .neq("id", "00000000-0000-0000-0000-000000000000");
  if (error) {
    console.error(error);
    alert("Reset failed.");
    return;
  }
  assignments.clear();
  renderAssignments();
  setNotice("info", "All assignments cleared.");
});

refreshBtn.addEventListener("click", () => {
  loadAssignments();
});

seedBtn.addEventListener("click", () => {
  seedSlots();
});

historyRefreshBtn.addEventListener("click", () => {
  loadHistory();
});

async function init() {
  setConnectionStatus(false, "Connecting...");
  renderAgentOptions();
  await ensureSlots();
  rebuildSlotMap();
  renderBoard();
  await loadAssignments();
  await subscribe();

  const today = new Date();
  dateLabelEl.textContent = today.toLocaleDateString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

init();

(() => {
  updateAdminUI();
  loadAgents();
})();
