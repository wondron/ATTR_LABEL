(() => {
  "use strict";

  function parseFoods(raw) {
    return Array.from(new Set(String(raw || "").split(/[\r\n,，、;；]+/).map((name) => name.trim()).filter(Boolean)));
  }

  function portionLabels(count) {
    if (!Number.isSafeInteger(count) || count < 1 || count > 100) return [];
    return count === 3 ? ["小", "中", "大"] : Array.from({ length: count }, (_, index) => String(index + 1));
  }

  function estimatePlan(payload) {
    const foodCount = payload.foods.length;
    const casesPerFood = payload.containers.length * payload.accessories.length * (payload.rack_level_max - payload.rack_level_min + 1) * payload.portion_count;
    const availablePerFood = casesPerFood * payload.photos_per_case;
    const selectedPerFood = payload.target_per_food === null ? availablePerFood : payload.target_per_food;
    return {
      food_count: foodCount,
      cases_per_food: casesPerFood,
      available_per_food: availablePerFood,
      selected_per_food: selectedPerFood,
      total_photos: selectedPerFood * foodCount,
      sampled: selectedPerFood < availablePerFood
    };
  }

  if (typeof module === "object" && module.exports) module.exports = { parseFoods, portionLabels, estimatePlan };
  if (typeof document === "undefined") return;

  const ids = [
    "planForm", "planSettings", "foodNames", "foodListCount", "containerChoices", "accessoryChoices",
    "rackLevelMin", "rackLevelMax", "portionCount", "photosPerCase", "targetPerFood", "portionPreview",
    "generatePlanButton", "downloadPlanButton", "retryConfigButton", "configStatus", "configError",
    "configErrorText", "formError", "estimateFoods", "estimatePerFood", "estimatePerFoodDetail",
    "estimateTotal", "estimateFormula", "estimateHint", "resultBadge", "resultHeading", "resultDescription",
    "staleResultNotice", "emptyPlan", "planTableRegion", "planRows", "tableRange", "previousPlanPage",
    "nextPlanPage", "planPageInfo"
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
  const state = { config: null, loading: false, generating: false, result: null, stale: false, revision: 0, page: 0 };
  const PAGE_SIZE = 50;
  const numberFormat = new Intl.NumberFormat("zh-CN");
  const format = (value) => numberFormat.format(value);

  function showError(message) {
    elements.formError.textContent = message || "";
    elements.formError.hidden = !message;
  }

  function friendlyError(error, fallback) {
    if (error && error.name === "TypeError") return "无法连接服务器，请检查网络后重试。";
    if (error && error.name === "SyntaxError") return "服务器返回的内容无法解析，请稍后重试。";
    return error && error.message ? error.message : fallback;
  }

  function selectedValues(container) {
    return Array.from(container.querySelectorAll("input:checked"), (input) => input.value);
  }

  function integerValue(input, label, { optional = false, min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
    const raw = String(input.value).trim();
    if (optional && !raw) return null;
    const value = Number(raw);
    if (!raw || !Number.isSafeInteger(value) || value < min || value > max) {
      throw new Error(`${label}请填写 ${min}${max < Number.MAX_SAFE_INTEGER ? `～${format(max)}` : " 及以上"}的整数。`);
    }
    return value;
  }

  function readPayload() {
    const limits = (state.config && state.config.limits) || {};
    const foods = parseFoods(elements.foodNames.value);
    if (!foods.length) throw new Error("请至少填写一种食物名称。");
    if (foods.length > (limits.max_foods || 1000)) throw new Error(`一次最多填写 ${format(limits.max_foods || 1000)} 种食物。`);
    if (foods.some((name) => Array.from(name).length > (limits.max_food_name_length || 200))) throw new Error(`食物名称不能超过 ${limits.max_food_name_length || 200} 个字符。`);
    if (foods.some((name) => /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name))) throw new Error("食物名称不能包含制表符、换行或其他控制字符。");
    const containers = selectedValues(elements.containerChoices);
    const accessories = selectedValues(elements.accessoryChoices);
    if (!containers.length) throw new Error("请至少选择一种容器，不使用容器可选择“无”。");
    if (!accessories.length) throw new Error("请至少选择一种配件，不使用配件可选择“无”。");
    const rackMin = integerValue(elements.rackLevelMin, "起始层位", { min: 0, max: 5 });
    const rackMax = integerValue(elements.rackLevelMax, "结束层位", { min: 0, max: 5 });
    if (rackMin > rackMax) throw new Error("起始层位不能大于结束层位。");
    const payload = {
      foods,
      containers,
      accessories,
      rack_level_min: rackMin,
      rack_level_max: rackMax,
      portion_count: integerValue(elements.portionCount, "分量规格数量", { max: limits.portion_count || 100 }),
      photos_per_case: integerValue(elements.photosPerCase, "每种情况采集数量"),
      target_per_food: integerValue(elements.targetPerFood, "每种食物的目标张数", { optional: true })
    };
    const estimate = estimatePlan(payload);
    if (!Number.isSafeInteger(estimate.available_per_food) || estimate.available_per_food > (limits.max_available_per_food || 1000000000)) {
      throw new Error(`每种食物的完整计划最多 ${format(limits.max_available_per_food || 1000000000)} 张，请减少条件或每种情况张数。`);
    }
    if (estimate.selected_per_food > estimate.available_per_food) {
      throw new Error(`每种食物最多可拍 ${format(estimate.available_per_food)} 张，目标张数不能超过该数量。`);
    }
    return payload;
  }

  function refreshEstimate() {
    const foods = parseFoods(elements.foodNames.value);
    elements.foodListCount.textContent = `${format(foods.length)} 种`;
    elements.estimateFoods.textContent = format(foods.length);
    const portionCount = Number(elements.portionCount.value);
    const labels = portionLabels(portionCount);
    const fragment = document.createDocumentFragment();
    for (const label of labels.slice(0, 12)) {
      const tag = document.createElement("span");
      tag.textContent = label;
      fragment.append(tag);
    }
    if (labels.length > 12) {
      const remaining = document.createElement("span");
      remaining.textContent = `… 共 ${labels.length} 档`;
      fragment.append(remaining);
    }
    elements.portionPreview.replaceChildren(fragment);
    if (!state.config) return;
    try {
      const payload = readPayload();
      const estimate = estimatePlan(payload);
      elements.estimatePerFood.textContent = format(estimate.selected_per_food);
      elements.estimatePerFoodDetail.textContent = estimate.sampled ? `从完整 ${format(estimate.available_per_food)} 张中抽样` : "张 · 保留全部情况";
      elements.estimateTotal.textContent = format(estimate.total_photos);
      elements.estimateFormula.textContent = `每种食物全量：${payload.containers.length} 种容器 × ${payload.accessories.length} 种配件 × ${payload.rack_level_max - payload.rack_level_min + 1} 个层位 × ${payload.portion_count} 档规格 × ${format(payload.photos_per_case)} 张 = ${format(estimate.available_per_food)} 张`;
      elements.estimateHint.textContent = `${format(estimate.food_count)} 种食物 × 每种 ${format(estimate.selected_per_food)} 张 = 合计 ${format(estimate.total_photos)} 张${estimate.sampled ? "，每种食物分别随机抽样。" : "。"}`;
      elements.estimateHint.dataset.error = "false";
    } catch (error) {
      elements.estimatePerFood.textContent = "—";
      elements.estimatePerFoodDetail.textContent = "请完善拍摄条件";
      elements.estimateTotal.textContent = "—";
      elements.estimateFormula.textContent = "每种食物：容器 × 配件 × 层位 × 分量规格 × 每种情况张数";
      elements.estimateHint.textContent = error.message;
      elements.estimateHint.dataset.error = "true";
    }
  }

  function refreshActions() {
    elements.generatePlanButton.disabled = !state.config || state.loading || state.generating;
    elements.generatePlanButton.setAttribute("aria-busy", String(state.generating));
    elements.generatePlanButton.textContent = state.generating ? "正在生成计划…" : state.result ? "重新生成拍摄计划" : "生成拍摄计划";
    elements.downloadPlanButton.disabled = !state.result || state.stale || state.generating;
    elements.planSettings.disabled = !state.config || state.loading || state.generating;
  }

  function markChanged() {
    state.revision += 1;
    showError("");
    if (state.result) {
      state.stale = true;
      elements.staleResultNotice.hidden = false;
      elements.resultBadge.textContent = "待重新生成";
      elements.resultBadge.dataset.state = "stale";
    }
    refreshEstimate();
    refreshActions();
  }

  function renderChoices(container, options, name) {
    const selected = selectedValues(container);
    const defaults = selected.length ? selected : ["无"];
    const fragment = document.createDocumentFragment();
    for (const value of options) {
      const label = document.createElement("label");
      label.className = "plan-choice";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.name = name;
      input.value = value;
      input.checked = defaults.includes(value);
      const text = document.createElement("span");
      text.textContent = value;
      label.append(input, text);
      fragment.append(label);
    }
    container.replaceChildren(fragment);
  }

  async function responseError(response, fallback) {
    try {
      const body = await response.json();
      if (typeof body.detail === "string") return body.detail;
      if (body.detail && !Array.isArray(body.detail) && body.detail.message) return body.detail.message;
      if (Array.isArray(body.detail)) return body.detail.map((item) => item.msg || "拍摄条件无效").join("；");
      if (body.message) return body.message;
    } catch (_) { /* A non-JSON server error still receives a readable message. */ }
    return `${fallback}（HTTP ${response.status}）`;
  }

  async function loadConfig() {
    if (state.loading) return;
    state.loading = true;
    elements.configError.hidden = true;
    elements.configStatus.textContent = "正在加载拍摄选项…";
    elements.configStatus.dataset.state = "loading";
    elements.retryConfigButton.disabled = true;
    refreshActions();
    try {
      const response = await fetch("/api/v1/shooting-plan/config", { cache: "no-store" });
      if (!response.ok) throw new Error(await responseError(response, "拍摄选项加载失败"));
      const config = await response.json();
      if (!Array.isArray(config.containers) || !config.containers.length || !Array.isArray(config.accessories) || !config.accessories.length || !Array.isArray(config.rack_levels) || !config.rack_levels.length) throw new Error("服务器返回的拍摄选项不完整，请重新加载。");
      state.config = config;
      renderChoices(elements.containerChoices, config.containers, "containers");
      renderChoices(elements.accessoryChoices, config.accessories, "accessories");
      for (const [select, defaultValue] of [[elements.rackLevelMin, 1], [elements.rackLevelMax, 3]]) {
        const previous = select.value;
        const fragment = document.createDocumentFragment();
        for (const level of config.rack_levels) {
          const option = document.createElement("option");
          option.value = String(level);
          option.textContent = level === 0 ? "0（底板层）" : `第 ${level} 层`;
          fragment.append(option);
        }
        select.replaceChildren(fragment);
        select.value = config.rack_levels.map(String).includes(previous) ? previous : String(defaultValue);
      }
      elements.portionCount.max = String((config.limits && config.limits.portion_count) || 100);
      elements.configStatus.textContent = "拍摄选项已就绪";
      elements.configStatus.dataset.state = "ready";
      refreshEstimate();
    } catch (error) {
      elements.configStatus.textContent = "拍摄选项加载失败";
      elements.configStatus.dataset.state = "error";
      elements.configErrorText.textContent = friendlyError(error, "无法连接服务器，请稍后重新加载。");
      elements.configError.hidden = false;
    } finally {
      state.loading = false;
      elements.retryConfigButton.disabled = false;
      refreshActions();
    }
  }

  function renderPage() {
    if (!state.result) return;
    const rows = state.result.rows;
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    state.page = Math.min(Math.max(state.page, 0), pages - 1);
    const start = state.page * PAGE_SIZE;
    const fragment = document.createDocumentFragment();
    for (const row of rows.slice(start, start + PAGE_SIZE)) {
      const tr = document.createElement("tr");
      for (const value of [row.food_name, row.container_type, row.accessory_type, row.rack_level === 0 ? "0（底板层）" : `第 ${row.rack_level} 层`, row.portion_label]) {
        const td = document.createElement("td");
        td.textContent = String(value);
        tr.append(td);
      }
      const count = document.createElement("td");
      count.className = "plan-count-column";
      const badge = document.createElement("span");
      badge.className = "plan-photo-count";
      badge.textContent = format(row.count);
      count.append(badge);
      tr.append(count);
      fragment.append(tr);
    }
    elements.planRows.replaceChildren(fragment);
    elements.tableRange.textContent = `第 ${format(start + 1)}–${format(Math.min(start + PAGE_SIZE, rows.length))} 行，共 ${format(rows.length)} 行`;
    elements.planPageInfo.textContent = `${state.page + 1} / ${pages}`;
    elements.previousPlanPage.disabled = state.page === 0;
    elements.nextPlanPage.disabled = state.page >= pages - 1;
  }

  async function generatePlan(event) {
    event.preventDefault();
    if (!state.config || state.generating) return;
    let payload;
    try {
      payload = readPayload();
    } catch (error) {
      showError(error.message);
      return;
    }
    const requestRevision = state.revision;
    state.generating = true;
    showError("");
    refreshActions();
    try {
      const response = await fetch("/api/v1/shooting-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(payload)
      });
      if (!response.ok) throw new Error(await responseError(response, "拍摄计划生成失败"));
      const result = await response.json();
      if (!Array.isArray(result.rows) || !result.summary || typeof result.text !== "string") throw new Error("服务器返回的拍摄计划不完整，请重新生成。");
      state.result = result;
      state.stale = state.revision !== requestRevision;
      state.page = 0;
      elements.emptyPlan.hidden = true;
      elements.planTableRegion.hidden = false;
      elements.staleResultNotice.hidden = !state.stale;
      elements.resultBadge.textContent = state.stale ? "待重新生成" : result.summary.sampled ? "随机抽样完成" : "全量计划";
      elements.resultBadge.dataset.state = state.stale ? "stale" : "ready";
      elements.resultDescription.textContent = `${format(result.summary.food_count)} 种食物 · 每种 ${format(result.summary.selected_per_food)} 张 · 合计 ${format(result.summary.total_photos)} 张 · ${format(result.summary.total_rows)} 种情况`;
      renderPage();
    } catch (error) {
      showError(friendlyError(error, "无法连接服务器，请稍后重新生成。"));
    } finally {
      state.generating = false;
      refreshActions();
    }
  }

  function downloadPlan() {
    if (!state.result || state.stale || state.generating) return;
    const blob = new Blob(["\ufeff", state.result.text], { type: "text/plain;charset=utf-8" });
    const objectURL = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const now = new Date();
    const timestamp = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("");
    link.href = objectURL;
    link.download = `拍摄计划_${timestamp}.txt`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectURL), 1000);
  }

  elements.planForm.addEventListener("input", markChanged);
  elements.planForm.addEventListener("change", markChanged);
  elements.planForm.addEventListener("submit", generatePlan);
  elements.retryConfigButton.addEventListener("click", loadConfig);
  elements.downloadPlanButton.addEventListener("click", downloadPlan);
  elements.previousPlanPage.addEventListener("click", () => { state.page -= 1; renderPage(); });
  elements.nextPlanPage.addEventListener("click", () => { state.page += 1; renderPage(); });
  refreshEstimate();
  loadConfig();
})();
