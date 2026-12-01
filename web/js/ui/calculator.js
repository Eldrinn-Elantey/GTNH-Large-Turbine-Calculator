import { calcRegularTurbine, calcXlTurbine } from "../calc.js";
import { formatNumber, formatDynamo, populateSelect, makeCombobox, DYNAMO_TIERS } from "../utils.js";
import { SortableTable } from "../table.js";
import { getVersion } from "../version.js";
import { t } from "../i18n.js";

const WIKI_URL = "https://wiki.gtnewhorizons.com/wiki/Large_Gas_Turbine";

/** Explanation of the Tight/Loose fit difference, shown as a tooltip next to the mode toggle. */
function makeModeHint() {
  const hint = document.createElement("span");
  hint.className = "mode-hint";
  hint.innerHTML =
    `<button type="button" class="mode-hint-icon" aria-label="?">?</button>` +
    `<span class="mode-hint-popup">` +
      `<span>${t("mode_hint_tight")}</span>` +
      `<span>${t("mode_hint_loose")}</span>` +
      `<span>${t("mode_hint_toggle")}</span>` +
      `<a href="${WIKI_URL}" target="_blank" rel="noopener">${t("mode_hint_wiki")}</a>` +
    `</span>`;
  const popup = hint.querySelector(".mode-hint-popup");
  hint.querySelector(".mode-hint-icon").addEventListener("click", () => {
    hint.classList.toggle("open");
    if (!hint.classList.contains("open")) return;
    // Shift left so the popup stays inside the viewport on narrow screens
    popup.style.left = "0px";
    const r = popup.getBoundingClientRect();
    const shift = Math.min(Math.max(0, r.right - (document.documentElement.clientWidth - 8)), Math.max(0, r.left - 8));
    if (shift) popup.style.left = `${-shift}px`;
  });
  return hint;
}

let _data = null;

export function clearCache() { _data = null; }

async function loadData() {
  if (_data) return _data;
  const v = getVersion();
  const [rotors, fuels] = await Promise.all([
    fetch(`data/${v}/rotors.json`).then(r => r.json()),
    fetch(`data/${v}/fuels.json`).then(r => r.json()),
  ]);
  _data = { rotors, fuels };
  return _data;
}

function makeToggle(options, onChange, selected = options[0]) {
  const group = document.createElement("div");
  group.className = "toggle-group";
  options.forEach(opt => {
    const btn = document.createElement("button");
    btn.className = "toggle-btn" + (opt === selected ? " active" : "");
    btn.textContent = opt;
    btn.addEventListener("click", () => {
      group.setValue(opt);
      onChange(opt);
    });
    group.appendChild(btn);
  });
  group.getValue = () => group.querySelector(".toggle-btn.active").textContent;
  group.setValue = value => {
    group.querySelectorAll(".toggle-btn").forEach(button => button.classList.toggle("active", button.textContent === value));
  };
  return group;
}

function makeResultRow(label, colorClass = "green") {
  const row = document.createElement("div");
  row.className = "result-row";
  row.innerHTML = `<span class="result-label">${label}</span><span class="result-value ${colorClass}">—</span>`;
  row.setValue = v => { row.querySelector(".result-value").textContent = v; };
  return row;
}

/**
 * One card with Steam / Gas / Plasma tabs inside.
 * Each tab remembers its own mode/fuel/flow state.
 */
const LIFETIME_UNITS = [
  { label: "s",    factor: 1 },
  { label: "min",  factor: 1 / 60 },
  { label: "h",    factor: 1 / 3600 },
  { label: "days", factor: 1 / 86400 },
];

function formatLifetime(seconds, unit) {
  const val = seconds * unit.factor;
  // Show more decimals for small values
  const formatted = val >= 100 ? formatNumber(Math.round(val)) : val.toFixed(2);
  return `${formatted} ${unit.label}`;
}

function buildTurbineCard(fuelMap, calcFn, sharedState, saved = {}, onChange = () => {}) {
  const card = document.createElement("div");
  card.className = "card card-narrow";

  // --- Tab bar ---
  const tabBar = document.createElement("div");
  tabBar.className = "fuel-tabs";
  const TYPES = [
    { key: "steam",  label: "💧 Steam"  },
    { key: "gas",    label: "🔥 Gas"    },
    { key: "plasma", label: "⚡ Plasma" },
  ];

  // Per-tab state (mode, fuel, flow)
  const tabState = {};
  let activeType = TYPES.some(({ key }) => key === saved.activeType) ? saved.activeType : "steam";
  TYPES.forEach(({ key }) => {
    const previous = saved.tabs?.[key];
    tabState[key] = {
      mode: previous?.mode === "Loose" ? "Loose" : "Tight",
      fuel: fuelMap[key].find(fuel => fuel.name === previous?.fuel)?.name ?? fuelMap[key][0]?.name ?? "",
      flow: previous?.flow === "Manual" ? "Manual" : "Optimal",
      manualFlow: typeof previous?.manualFlow === "string" ? previous.manualFlow : "1000",
      lifetime: LIFETIME_UNITS.some(unit => unit.label === previous?.lifetime) ? previous.lifetime : "days",
    };
  });

  card.snapshot = () => ({ activeType, tabs: tabState });

  // Build content panels (one per type, show/hide on tab switch)
  const panels = {};
  TYPES.forEach(({ key }) => {
    const panel = document.createElement("div");
    panel.dataset.panel = key;
    if (key !== activeType) panel.classList.add("hidden");

    // Mode
    const modeRow = document.createElement("div");
    modeRow.className = "setting-row";
    modeRow.innerHTML = `<span class="setting-label">${t("label_mode")}</span>`;
    const modeToggle = makeToggle(["Tight", "Loose"], val => {
      tabState[key].mode = val;
      recalc(key, "mode");
    }, tabState[key].mode);
    modeRow.appendChild(modeToggle);
    modeRow.appendChild(makeModeHint());
    panel.appendChild(modeRow);

    // Fuel
    const fuelRow = document.createElement("div");
    fuelRow.className = "setting-row";
    fuelRow.innerHTML = `<span class="setting-label">${t("label_fuel")}</span>`;
    const fuelSel = document.createElement("select");
    populateSelect(fuelSel, fuelMap[key].map(f => f.name), tabState[key].fuel);
    fuelSel.addEventListener("change", () => { tabState[key].fuel = fuelSel.value; recalc(key, "fuel"); });
    fuelRow.appendChild(fuelSel);
    panel.appendChild(fuelRow);

    // Flow
    const flowRow = document.createElement("div");
    flowRow.className = "setting-row";
    flowRow.innerHTML = `<span class="setting-label">${t("label_flow")}</span>`;
    const flowToggle = makeToggle(["Optimal", "Manual"], val => {
      tabState[key].flow = val;
      manualInput.style.display = val === "Manual" ? "inline" : "none";
      recalc(key, "flow");
    }, tabState[key].flow);
    const manualInput = document.createElement("input");
    manualInput.type = "number";
    manualInput.min = 1;
    manualInput.value = tabState[key].manualFlow;
    manualInput.style.display = tabState[key].flow === "Manual" ? "inline" : "none";
    manualInput.style.marginLeft = "8px";
    manualInput.addEventListener("input", () => { tabState[key].manualFlow = manualInput.value; recalc(key, "flow"); });
    flowRow.appendChild(flowToggle);
    flowRow.appendChild(manualInput);
    panel.appendChild(flowRow);

    const hr = document.createElement("hr");
    hr.className = "divider";
    panel.appendChild(hr);

    // Results
    const rows = {
      optFlow:    makeResultRow(t("result_opt_flow"), "cyan"),
      optOutput:  makeResultRow(t("result_output"), "green"),
      effFlow:    makeResultRow(t("result_eff_flow"), "cyan"),
      effOutput:  makeResultRow(t("result_eff_output"), "green"),
      dynamo:     makeResultRow(t("result_dynamo_hatches"), "purple"),
      rotorEff:   makeResultRow(t("result_rotor_eff"), "muted"),
      durability: makeResultRow(t("result_durability"), "muted"),
      lifetime:   makeResultRow(t("result_lifetime"), "yellow"),
    };

    // Lifetime unit toggle — default days
    const lifetimeRow = rows.lifetime;
    const unitToggle = makeToggle(LIFETIME_UNITS.map(unit => unit.label), value => {
      tabState[key].lifetime = value;
      recalc(key, "lifetime");
    }, tabState[key].lifetime);
    unitToggle.style.cssText = "margin-left:8px;transform:scale(0.85);transform-origin:right center;";
    const lifetimeLabel = lifetimeRow.querySelector(".result-label");
    lifetimeLabel.appendChild(unitToggle);

    Object.values(rows).forEach(r => panel.appendChild(r));

    panels[key] = {
      el: panel, fuelSel, rows, modeToggle, flowToggle, manualInput, unitToggle,
      anchors: { fuel: fuelRow, mode: modeRow, flow: flowRow, lifetime: lifetimeLabel },
    };
    card.appendChild(panel);
  });

  // --- Tab click handlers ---
  const tabs = {};
  TYPES.forEach(({ key, label }) => {
    const tab = document.createElement("div");
    tab.className = `fuel-tab ${key}` + (key === activeType ? " active" : "");
    tab.textContent = label;
    tabs[key] = tab;
    tab.addEventListener("click", () => {
      selectType(key);
      recalc(key, "type");
    });
    tabBar.appendChild(tab);
  });

  card.insertBefore(tabBar, card.firstChild);

  function selectType(type) {
    activeType = type;
    Object.entries(tabs).forEach(([key, tab]) => tab.classList.toggle("active", key === type));
    Object.entries(panels).forEach(([key, panel]) => panel.el.classList.toggle("hidden", key !== type));
  }

  card.linkAnchor = field => panels[activeType].anchors[field];

  card.copySetting = (field, source) => {
    const from = source.tabs[source.activeType];
    if (field === "fuel") selectType(source.activeType);
    const current = tabState[activeType];
    const panel = panels[activeType];
    switch (field) {
      case "fuel":
        panel.fuelSel.value = current.fuel = from.fuel;
        break;
      case "mode":
        panel.modeToggle.setValue(current.mode = from.mode);
        break;
      case "flow":
        if (activeType !== source.activeType) return;
        panel.flowToggle.setValue(current.flow = from.flow);
        panel.manualInput.style.display = from.flow === "Manual" ? "inline" : "none";
        if (from.flow === "Manual") panel.manualInput.value = current.manualFlow = from.manualFlow;
        break;
      case "lifetime":
        panel.unitToggle.setValue(current.lifetime = from.lifetime);
        break;
    }
  };

  function recalc(type, field) {
    card.result = null;
    calculate(type);
    onChange(field);
  }

  function calculate(type) {
    if (!sharedState.rotor) return;
    const st = tabState[type];
    const fuelList = fuelMap[type];
    const f = fuelList.find(x => x.name === st.fuel) ?? fuelList[0];
    if (!f) return;
    const isManual = st.flow === "Manual";
    const manualFlow = isManual ? parseFloat(st.manualFlow) || 1000 : null;

    const r = calcFn(type, sharedState.rotor, sharedState.size, st.mode, f.name, f.eu_l, manualFlow);
    const { rows } = panels[type];
    const lifetimeUnit = LIFETIME_UNITS.find(unit => unit.label === st.lifetime);
    const flowUnit = type === "plasma" ? "L/s" : "L/t";
    rows.optFlow.style.display  = isManual ? "none" : "";
    rows.optOutput.style.display = isManual ? "none" : "";
    rows.effFlow.style.display  = isManual ? "" : "none";
    rows.effOutput.style.display = isManual ? "" : "none";

    rows.optFlow.setValue(`${formatNumber(r.optFlow)} ${flowUnit}`);
    rows.optOutput.setValue(`${formatNumber(r.optOutput)} EU/t`);
    rows.dynamo.setValue(formatDynamo(isManual ? r.effOutput : r.optOutput, sharedState.dynamoTier));
    rows.effFlow.setValue(`${formatNumber(r.effFlow)} ${flowUnit}`);
    rows.effOutput.setValue(`${formatNumber(r.effOutput)} EU/t`);
    rows.rotorEff.setValue(`${(r.rotorEff * 100).toFixed(1)}%`);
    rows.durability.setValue(formatNumber(r.durability));
    rows.lifetime.setValue(formatLifetime(r.lifetime, lifetimeUnit));
    card.result = {
      type, fuel: f.name, isManual, flowUnit, dynamoTier: sharedState.dynamoTier,
      flow: isManual ? r.effFlow : r.optFlow,
      output: isManual ? r.effOutput : r.optOutput,
      efficiency: r.rotorEff * 100,
      durability: r.durability,
      lifetime: r.lifetime, lifetimeUnit,
    };
  }

  // Recalc currently visible tab
  card.recalc = field => recalc(activeType, field);

  return card;
}

/** Shared settings: tier filter + rotor select + blade size + dynamo tier. */
function buildSharedSettings(rotors, onChange, saved = {}) {
  const state = { rotor: null, size: "Normal", dynamoTier: "EV" };

  // Unique tiers sorted
  const tiers = ["All", ...new Set(rotors.map(r => r.tier).sort((a, b) => a - b))];
  let filteredRotors = rotors;

  const div = document.createElement("div");
  div.className = "card card-narrow";
  div.style.cssText = "margin-bottom:16px;";

  // Tier filter
  const tierRow = document.createElement("div");
  tierRow.className = "setting-row";
  tierRow.innerHTML = `<span class="setting-label">${t("label_rotor_tier")}</span>`;
  const tierSel = document.createElement("select");
  tierSel.style.width = "60px";
  populateSelect(tierSel, tiers.map(String), tiers.map(String).includes(saved.tier) ? saved.tier : "All");
  tierRow.appendChild(tierSel);
  div.appendChild(tierRow);

  // Rotor select (searchable combobox)
  const rotorRow = document.createElement("div");
  rotorRow.className = "setting-row";
  rotorRow.innerHTML = `<span class="setting-label">${t("label_rotor")}</span>`;
  const rotorCombo = makeCombobox(rotors.map(r => r.name), value => {
    state.rotor = filteredRotors.find(r => r.name === value) ?? rotors.find(r => r.name === value) ?? null;
    onChange();
  });
  rotorRow.appendChild(rotorCombo.el);
  div.appendChild(rotorRow);

  function refreshRotors(notify = true) {
    const tier = tierSel.value;
    filteredRotors = tier === "All" ? rotors : rotors.filter(r => String(r.tier) === tier);
    rotorCombo.setItems(filteredRotors.map(r => r.name));
    state.rotor = filteredRotors[0] ?? null;
    if (notify) onChange();
  }

  tierSel.addEventListener("change", refreshRotors);

  // Size toggle — default Normal
  const sizeRow = document.createElement("div");
  sizeRow.className = "setting-row";
  sizeRow.innerHTML = `<span class="setting-label">${t("label_blade_size")}</span>`;
  const sizes = ["Small", "Normal", "Large", "Huge"];
  state.size = sizes.includes(saved.size) ? saved.size : "Normal";
  const sizeToggle = makeToggle(sizes, val => {
    state.size = val;
    onChange("size");
  }, state.size);
  sizeRow.appendChild(sizeToggle);
  div.appendChild(sizeRow);

  // Dynamo tier
  const dynamoRow = document.createElement("div");
  dynamoRow.className = "setting-row";
  dynamoRow.innerHTML = `<span class="setting-label">${t("label_dynamos")}</span>`;
  const dynamoSel = document.createElement("select");
  dynamoSel.style.width = "90px";
  const dynamoTiers = DYNAMO_TIERS.map(([name]) => name);
  state.dynamoTier = dynamoTiers.includes(saved.dynamoTier) ? saved.dynamoTier : "EV";
  populateSelect(dynamoSel, dynamoTiers, state.dynamoTier);
  dynamoSel.addEventListener("change", () => { state.dynamoTier = dynamoSel.value; onChange("dynamoTier"); });
  dynamoRow.appendChild(dynamoSel);
  div.appendChild(dynamoRow);

  // Initial populate — skip onChange, buildTurbineTab calls recalc explicitly after card is created
  refreshRotors(false);

  state.rotor = filteredRotors.find(rotor => rotor.name === saved.rotor) ?? state.rotor;
  if (state.rotor) rotorCombo.setValue(state.rotor.name);
  return {
    el: div, state,
    anchors: { size: sizeRow, dynamoTier: dynamoRow },
    copySetting(field, source) {
      if (field === "size") sizeToggle.setValue(state.size = source.size);
      if (field === "dynamoTier") dynamoSel.value = state.dynamoTier = source.dynamoTier;
    },
    snapshot: () => ({ rotor: state.rotor?.name, size: state.size, dynamoTier: state.dynamoTier, tier: tierSel.value }),
  };
}

function buildSlot(slotsEl, data, calcFn, removable, saved, onChange, id) {
  const fuelMap = { steam: data.fuels.steam, gas: data.fuels.gas, plasma: data.fuels.plasma };

  const slot = document.createElement("div");
  slot.className = "calc-slot";
  slot.dataset.compareId = String(id);

  // Remove button
  if (removable) {
    const removeBtn = document.createElement("button");
    removeBtn.className = "slot-remove-btn";
    removeBtn.textContent = "×";
    removeBtn.title = "Remove";
    removeBtn.addEventListener("click", () => { slot.remove(); onChange(); });
    slot.appendChild(removeBtn);
  }

  const settings = buildSharedSettings(data.rotors, field => turbineCard.recalc(field), saved?.settings ?? {});
  const turbineCard = buildTurbineCard(fuelMap, calcFn, settings.state, saved?.card ?? {}, field => onChange(slot, field));
  slot.linkAnchor = field => settings.anchors[field] ?? turbineCard.linkAnchor(field);
  slot.copySetting = (field, source) => {
    if (settings.anchors[field]) settings.copySetting(field, source.settings);
    else turbineCard.copySetting(field, source.card);
  };
  slot.snapshot = () => ({ settings: settings.snapshot(), card: turbineCard.snapshot() });
  slot.turbine = turbineCard;

  slot.appendChild(settings.el);
  slot.appendChild(turbineCard);
  slotsEl.appendChild(slot);
  turbineCard.recalc();
}

function formatDifference(value, unit, decimals = 0) {
  if (!Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toLocaleString(undefined, { maximumFractionDigits: decimals })} ${unit}`;
}

function renderDifference(el, left, right) {
  const title = document.createElement("strong");
  title.textContent = t("card_compare_difference");
  el.replaceChildren(title);
  if (!left || !right) return;
  const sameFlow = left.type === right.type && left.fuel === right.fuel && left.isManual === right.isManual;
  const sameTier = left.dynamoTier === right.dynamoTier;
  const voltage = DYNAMO_TIERS.find(([tier]) => tier === left.dynamoTier)?.[1];
  const hatchCount = result => Math.ceil(Math.max(0, result.output) / voltage);
  const lifetimeUnit = left.lifetimeUnit === right.lifetimeUnit ? left.lifetimeUnit : LIFETIME_UNITS[3];
  const rows = [
    ["label_flow", sameFlow ? left.flow - right.flow : NaN, left.flowUnit, 2],
    ["result_output", left.output - right.output, "EU/t", 2],
    ["result_dynamo_hatches", sameTier ? hatchCount(left) - hatchCount(right) : NaN, left.dynamoTier],
    ["result_rotor_eff", left.efficiency - right.efficiency, t("card_compare_points"), 1],
    ["result_durability", left.durability - right.durability, ""],
    ["result_lifetime", (left.lifetime - right.lifetime) * lifetimeUnit.factor, lifetimeUnit.label === "days" ? t("card_compare_days") : lifetimeUnit.label, 2],
  ];
  rows.forEach(([label, delta, unit, decimals = 0]) => {
    const rounded = Number.isFinite(delta) ? Number(delta.toFixed(decimals)) + 0 : NaN;
    const color = rounded > 0 ? "green" : rounded < 0 ? "red" : "";
    const row = makeResultRow(t(label), color);
    row.setValue(formatDifference(rounded, unit, decimals).trim());
    el.appendChild(row);
  });
}

function buildTurbineTab(el, data, calcFn, canCompare = false) {
  const slotsEl = document.createElement("div");
  slotsEl.className = "calc-slots";
  el.appendChild(slotsEl);

  const storageKey = `turbine-calculator:large:${getVersion()}`;
  let saved = [];
  if (canCompare) {
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey));
      if (Array.isArray(stored)) saved = stored;
    } catch {}
  }

  const addBtn = document.createElement("button");
  addBtn.className = "slot-add-btn";
  addBtn.textContent = "+ Add card";
  el.appendChild(addBtn);

  const compareBtn = document.createElement("button");
  compareBtn.className = "slot-add-btn card-compare-button";
  compareBtn.textContent = t("card_compare");
  compareBtn.setAttribute("aria-pressed", "false");
  const controls = document.createElement("div");
  controls.className = "card-compare-controls";
  controls.hidden = true;
  const leftSelect = document.createElement("select");
  const rightSelect = document.createElement("select");
  leftSelect.setAttribute("aria-label", t("card_compare_left"));
  rightSelect.setAttribute("aria-label", t("card_compare_right"));
  const swapBtn = document.createElement("button");
  swapBtn.type = "button";
  swapBtn.className = "slot-add-btn";
  swapBtn.textContent = t("card_compare_swap");
  controls.append(leftSelect, rightSelect, swapBtn);
  const difference = document.createElement("div");
  difference.className = "card card-difference";
  difference.hidden = true;
  let comparing = false;
  let restoring = true;
  let nextId = 0;
  let pair = [];
  let pairKey = "";
  let syncing = false;
  const links = new Set();
  const linkButtons = new Map();

  if (canCompare) {
    Object.entries({
      size: "label_blade_size",
      dynamoTier: "label_dynamos",
      fuel: "label_fuel",
      mode: "label_mode",
      flow: "label_flow",
      lifetime: "result_lifetime",
    }).forEach(([field, label]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "card-setting-link";
      button.textContent = "🔗";
      button.setAttribute("aria-label", t("card_compare_link") + " " + t(label).replace(/:$/, ""));
      button.title = button.getAttribute("aria-label");
      button.addEventListener("click", () => {
        if (links.delete(field)) update();
        else {
          links.add(field);
          syncSettings(pair[0], pair[1], field);
          update();
        }
      });
      linkButtons.set(field, button);
    });
  }

  function syncSettings(source, target, changed) {
    const values = source.snapshot();
    const changesType = changed === "fuel" || changed === "type";
    if (changesType && links.has("fuel")) target.copySetting("fuel", values);
    for (const field of links) {
      if (field !== "fuel" && (field === changed || changesType && field !== "size" && field !== "dynamoTier")) {
        target.copySetting(field, values);
      }
    }
    syncing = true;
    try {
      target.turbine.recalc();
    } finally {
      syncing = false;
    }
  }

  function onSlotChange(slot, field) {
    if (syncing) return;
    if (comparing && pair.includes(slot) && (links.has(field) || field === "type" && links.size)) {
      syncSettings(slot, pair.find(other => other !== slot), field);
    }
    update();
  }

  if (canCompare) {
    el.append(compareBtn, controls);
    slotsEl.append(difference);
  }

  function update() {
    if (!canCompare || restoring) return;
    const slots = [...slotsEl.querySelectorAll(".calc-slot")];
    try {
      localStorage.setItem(storageKey, JSON.stringify(slots.map(slot => slot.snapshot())));
    } catch {}

    compareBtn.hidden = slots.length < 2;
    comparing &&= slots.length >= 2;
    compareBtn.setAttribute("aria-pressed", String(comparing));
    controls.hidden = difference.hidden = !comparing;
    slotsEl.classList.toggle("is-comparing", comparing);
    slots.forEach(slot => slot.classList.remove("compare-left", "compare-right"));
    if (!comparing) {
      pair = [];
      pairKey = "";
      links.clear();
      linkButtons.forEach(button => button.remove());
      return;
    }

    const ids = slots.map(slot => slot.dataset.compareId);
    const labels = slots.map((slot, index) => `${index + 1}. ${slot.snapshot().settings.rotor ?? "—"}`);
    const left = ids.includes(leftSelect.value) ? leftSelect.value : ids[0];
    const right = ids.includes(rightSelect.value) && rightSelect.value !== left
      ? rightSelect.value : ids.find(id => id !== left);
    [[leftSelect, left, right], [rightSelect, right, left]].forEach(([select, value, excluded]) => {
      select.replaceChildren(...ids.map((id, index) => {
        const option = new Option(labels[index], id, false, id === value);
        option.disabled = id === excluded;
        return option;
      }));
    });

    const leftSlot = slots[ids.indexOf(left)];
    const rightSlot = slots[ids.indexOf(right)];
    const nextPairKey = [left, right].sort().join(":");
    if (nextPairKey !== pairKey) links.clear();
    pairKey = nextPairKey;
    pair = [leftSlot, rightSlot];
    linkButtons.forEach((button, field) => {
      const anchor = leftSlot.linkAnchor(field);
      if (button.parentElement !== anchor) anchor.appendChild(button);
      button.setAttribute("aria-pressed", String(links.has(field)));
      button.disabled = field === "flow" && !links.has(field) &&
        leftSlot.turbine.snapshot().activeType !== rightSlot.turbine.snapshot().activeType;
    });
    leftSlot.classList.add("compare-left");
    rightSlot.classList.add("compare-right");
    renderDifference(difference, leftSlot.turbine.result, rightSlot.turbine.result);
  }

  function addSlot(values, removable) {
    buildSlot(slotsEl, data, calcFn, removable, values, onSlotChange, nextId++);
  }

  (saved.length ? saved : [null]).forEach((values, index) => addSlot(values, index > 0));
  restoring = false;
  update();
  addBtn.addEventListener("click", () => addSlot(null, true));
  compareBtn.addEventListener("click", () => { comparing = !comparing; update(); });
  leftSelect.addEventListener("change", update);
  rightSelect.addEventListener("change", update);
  swapBtn.addEventListener("click", () => {
    const left = leftSelect.value;
    leftSelect.value = rightSelect.value;
    rightSelect.value = left;
    update();
  });
}

function buildCompareTab(el, data) {
  const FUEL_TYPES = ["steam", "gas", "plasma"];
  const fuelMap = { steam: data.fuels.steam, gas: data.fuels.gas, plasma: data.fuels.plasma };

  const state = {
    turbine: "large",
    fuelType: "gas",
    fuel: fuelMap.gas[0],
    mode: "Tight",
    size: "Normal",
    dynamoTier: "EV",
    tierFilter: "All",
  };

  // Settings card
  const settings = document.createElement("div");
  settings.className = "card";
  settings.style.cssText = "margin-bottom:16px;max-width:700px;";

  function row(labelText) {
    const r = document.createElement("div");
    r.className = "setting-row";
    r.innerHTML = `<span class="setting-label">${labelText}</span>`;
    return r;
  }

  // Turbine type
  const turbineRow = row(t("label_turbine"));
  const turbineToggle = makeToggle(["Large", "XL"], val => { state.turbine = val.toLowerCase(); rebuild(); });
  turbineRow.appendChild(turbineToggle);
  settings.appendChild(turbineRow);

  // Fuel type tabs → simple toggle
  const ftRow = row(t("label_fuel_type"));
  const ftToggle = makeToggle(["Steam", "Gas", "Plasma"], val => {
    state.fuelType = val.toLowerCase();
    state.fuel = fuelMap[state.fuelType][0];
    populateSelect(fuelSel, fuelMap[state.fuelType].map(f => f.name), state.fuel.name);
    rebuild();
  });
  // default Gas active
  ftToggle.querySelectorAll(".toggle-btn")[0].classList.remove("active");
  ftToggle.querySelectorAll(".toggle-btn")[1].classList.add("active");
  ftRow.appendChild(ftToggle);
  settings.appendChild(ftRow);

  // Fuel select
  const fuelRow = row(t("label_fuel"));
  const fuelSel = document.createElement("select");
  fuelSel.style.width = "200px";
  populateSelect(fuelSel, fuelMap.gas.map(f => f.name), fuelMap.gas[0].name);
  fuelSel.addEventListener("change", () => {
    state.fuel = fuelMap[state.fuelType].find(f => f.name === fuelSel.value) ?? fuelMap[state.fuelType][0];
    rebuild();
  });
  fuelRow.appendChild(fuelSel);
  settings.appendChild(fuelRow);

  // Mode
  const modeRow = row(t("label_mode"));
  const modeToggle = makeToggle(["Tight", "Loose"], val => { state.mode = val; rebuild(); });
  modeRow.appendChild(modeToggle);
  modeRow.appendChild(makeModeHint());
  settings.appendChild(modeRow);

  // Blade size
  const sizeRow = row(t("label_blade_size"));
  const sizeToggle = makeToggle(["Small", "Normal", "Large", "Huge"], val => { state.size = val; rebuild(); });
  // default Normal
  sizeToggle.querySelectorAll(".toggle-btn")[0].classList.remove("active");
  sizeToggle.querySelectorAll(".toggle-btn")[1].classList.add("active");
  sizeRow.appendChild(sizeToggle);
  settings.appendChild(sizeRow);

  // Dynamo tier
  const dynRow = row(t("label_dynamo_tier"));
  const dynSel = document.createElement("select");
  dynSel.style.width = "90px";
  populateSelect(dynSel, DYNAMO_TIERS.map(([n]) => n), "EV");
  dynSel.addEventListener("change", () => { state.dynamoTier = dynSel.value; rebuild(); });
  dynRow.appendChild(dynSel);
  settings.appendChild(dynRow);

  // Rotor tier filter
  const tiers = ["All", ...new Set(data.rotors.map(r => r.tier).sort((a, b) => a - b))];
  const tierRow = row(t("label_rotor_tier"));
  const tierSel = document.createElement("select");
  tierSel.style.width = "60px";
  populateSelect(tierSel, tiers.map(String), "All");
  tierSel.addEventListener("change", () => { state.tierFilter = tierSel.value; rebuild(); });
  tierRow.appendChild(tierSel);
  settings.appendChild(tierRow);

  el.appendChild(settings);

  // Table container
  const tableWrap = document.createElement("div");
  el.appendChild(tableWrap);

  const columns = [
    { key: "name",     label: t("col_rotor"),              numeric: false, width: 200 },
    { key: "tier",     label: t("col_tier"),               numeric: true,  width: 50  },
    { key: "flow",     label: t("col_opt_flow"),           numeric: true,  width: 100 },
    { key: "output",   label: t("col_output"),             numeric: true,  width: 120 },
    { key: "dynamo",   label: t("result_dynamo_hatches"),  numeric: false, width: 160 },
    { key: "eff",      label: t("result_rotor_eff"),       numeric: true,  width: 90  },
    { key: "lifetime", label: t("col_lifetime_days"),      numeric: true,  width: 110 },
  ];

  let table = null;

  function rebuild() {
    const calcFn = state.turbine === "xl"
      ? (type, rotor, size, mode, fuelName, euL) => calcXlTurbine(type, rotor, size, mode, fuelName, euL, false, null)
      : (type, rotor, size, mode, fuelName, euL) => calcRegularTurbine(type, rotor, size, mode, fuelName, euL, null);

    const rotors = state.tierFilter === "All"
      ? data.rotors
      : data.rotors.filter(r => String(r.tier) === state.tierFilter);

    const flowUnit = state.fuelType === "plasma" ? "L/s" : "L/t";

    const rows = rotors.map(rotor => {
      const r = calcFn(state.fuelType, rotor, state.size, state.mode, state.fuel.name, state.fuel.eu_l);
      return {
        name:     rotor.name,
        tier:     String(rotor.tier),
        flow:     `${formatNumber(r.optFlow)} ${flowUnit}`,
        output:   `${formatNumber(r.optOutput)} EU/t`,
        dynamo:   formatDynamo(r.optOutput, state.dynamoTier),
        eff:      `${(r.rotorEff * 100).toFixed(1)}%`,
        lifetime: (r.lifetime / 86400).toFixed(2),
      };
    });

    if (!table) {
      table = new SortableTable(tableWrap, columns, rows);
      table.render();
    } else {
      table.update(rows);
    }
  }

  rebuild();
}

export async function initCalculator(el) {
  el.innerHTML = `
    <h2 class="section-title">${t("title_calculator")}</h2>
    <div class="sub-tabs">
      <div class="sub-tab active" data-tab="large">${t("tab_large_turbines")}</div>
      <div class="sub-tab" data-tab="xl">${t("tab_xl_turbines")}</div>
      <div class="sub-tab" data-tab="compare">${t("tab_compare_rotors")}</div>
    </div>
    <div id="calc-large"></div>
    <div id="calc-xl" class="hidden"></div>
    <div id="calc-compare" class="hidden"></div>
  `;

  const data = await loadData();
  const largeEl   = el.querySelector("#calc-large");
  const xlEl      = el.querySelector("#calc-xl");
  const compareEl = el.querySelector("#calc-compare");

  const regularCalc = (type, rotor, size, mode, fuelType, fuelValue, manualFlow) =>
    calcRegularTurbine(type, rotor, size, mode, fuelType, fuelValue, manualFlow);

  const xlCalc = (type, rotor, size, mode, fuelType, fuelValue, manualFlow) =>
    calcXlTurbine(type, rotor, size, mode, fuelType, fuelValue, false, manualFlow);

  buildTurbineTab(largeEl, data, regularCalc, true);

  let xlBuilt = false;
  let compareBuilt = false;

  el.querySelectorAll(".sub-tab").forEach(tab => {
    tab.addEventListener("click", async () => {
      el.querySelectorAll(".sub-tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      largeEl.classList.add("hidden");
      xlEl.classList.add("hidden");
      compareEl.classList.add("hidden");

      if (tab.dataset.tab === "large") {
        largeEl.classList.remove("hidden");
      } else if (tab.dataset.tab === "xl") {
        xlEl.classList.remove("hidden");
        if (!xlBuilt) { buildTurbineTab(xlEl, data, xlCalc); xlBuilt = true; }
      } else {
        compareEl.classList.remove("hidden");
        if (!compareBuilt) { buildCompareTab(compareEl, data); compareBuilt = true; }
      }
    });
  });
}
