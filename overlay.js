(function () {
  if (document.getElementById("ptit-scheduler-host")) return;

  const Core = globalThis.PTITSchedulerCore;
  if (!Core) {
    console.error("[PTIT Scheduler] Không tải được scheduler-core.js");
    return;
  }

  const {
    parseTkbString,
    getScheduleWeeks,
    sessionOccursInWeek,
    PERIOD_TIMES
  } = Core;

  const MATRIX_HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
  const WEEKS_PER_BAND = 10;
  const PRIORITY_WEIGHTS = [8, 6, 4.5, 3, 2, 1.5, 1, 0.5];

  let rawNhomTo = [];
  let uniqueSubjects = [];
  let webSelectedGroups = [];
  // Các lớp tín chỉ (dòng của bảng ĐKMH) đã gắn sao, khóa "MÃ MH|NHÓM|TỔ", theo thứ tự gắn sao.
  let starredKeys = [];
  // Mã các môn đang hiện trong bảng "Danh sách môn học mở đăng ký". API trả về mọi môn,
  // còn ĐIỀU KIỆN LỌC do trang tự lọc phía trình duyệt, nên danh sách "Chọn môn" bám theo bảng.
  let tableSubjects = { codes: null, partial: false, filter: "", signature: "" };
  // Môn trong bảng nhưng tạm bỏ qua khi xếp lịch (do áp dụng gợi ý "bỏ môn"); xoá khi bảng đổi.
  let droppedSubjectCodes = new Set();
  let hasSolvedOnce = false;
  let pinnedSubjectCodes = new Set();
  let validSchedules = [];
  let currentPlanIndex = 0;
  let currentWeeks = [];
  let constraintsState = Core.defaultConstraints();
  constraintsState.soft.preferDaysOff = [7, 8];
  let softPriorityOrder = ["daysOff", "gaps"];
  let courseCatalog = [], undoStates = [], stateVersion = 0, solveController;
  let dataFetchedAt = 0, partialData = false;
  let isCollapsed = false;

  function periodToHour(period) {
    return PERIOD_TIMES?.[period]?.start?.[0] ?? null;
  }

  // Tiêu chí đang bật VÀ thực sự có tác dụng (VD: "Tránh tiết" chưa chọn tiết nào thì không tính).
  // Chỉ các tiêu chí này mới được chia trọng số, để tiêu chí rỗng không làm loãng các tiêu chí khác.
  function activeSoftOrder() {
    return softPriorityOrder.filter((key) => key !== "preferredLecturer" && Core.softCriterionActive(key, constraintsState));
  }

  function syncSoftWeightsFromOrder() {
    const weights = {};
    for (const key of Object.keys(Core.defaultConstraints().soft.weights)) weights[key] = 0;
    activeSoftOrder().forEach((key, idx) => {
      weights[key] = PRIORITY_WEIGHTS[Math.min(idx, PRIORITY_WEIGHTS.length - 1)];
    });
    constraintsState.soft.weights = weights;
  }
  syncSoftWeightsFromOrder();

  const host = document.createElement("section");
  host.id = "ptit-scheduler-host";
  const pageFont = (() => {
    try {
      const f = getComputedStyle(document.body).fontFamily;
      return f && f !== "initial" ? f : '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    } catch {
      return '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    }
  })();
  host.style.cssText = "display:block;width:100%;margin:10px auto 14px;padding:0;box-sizing:border-box;";
  host.style.setProperty("--ptit-font", pageFont);
  const shadow = host.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <style>
      :host { all: initial; display: block; color: #212529; font-family: var(--ptit-font); font-size: 13px; -webkit-font-smoothing: antialiased; }
      * { box-sizing: border-box; font-family: var(--ptit-font); }

      #inlineShell {
        width: 100%;
        background: #ffffff;
        border: 1px solid #dee2e6;
        border-radius: 8px;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
        overflow: hidden;
      }
      #inlineShell.collapsed .shell-body { display: none; }

      .shell-header {
        background: #b91c1c;
        color: #fff;
        padding: 8px 14px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .shell-header h3 { margin: 0; font-size: 14px; font-weight: 700; letter-spacing: 0.01em; }
      .header-right { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .header-btn {
        background: rgba(255,255,255,0.14);
        color: #fff;
        border: 1px solid rgba(255,255,255,0.35);
        border-radius: 4px;
        padding: 4px 10px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .header-btn:hover { background: rgba(255,255,255,0.24); }

      /* Ma trận bên trái, bộ lọc bên phải; không đủ chỗ (ma trận ≥ 920px + bộ lọc ≥ 420px) thì bộ lọc xuống dưới. */
      .shell-body { padding: 12px 14px; background: #fff; display: flex; flex-wrap: wrap; align-items: flex-start; gap: 14px; }
      .main-col { flex: 3 1 920px; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
      .side-col { flex: 1 1 420px; min-width: 0; container-type: inline-size; }

      .nav-bar { display: flex; align-items: center; gap: 6px; font-weight: 600; color: #212529; flex-wrap: wrap; }
      .nav-bar button { padding: 4px 10px; border: 1px solid #ced4da; background: #fff; color: #212529; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: 500; }
      .nav-bar button:hover { background: #f8f9fa; }
      .plan-nav { justify-content: center; font-size: 12.5px; padding: 6px 8px; background: #f8f9fa; border: 1px solid #e9ecef; border-radius: 6px; }

      /* MA TRẬN 10 TUẦN/HÀNG KIỂU PTIT */
      #matrixContainer {
        display: flex;
        flex-direction: column;
        gap: 8px;
        overflow-x: auto;
      }
      table.matrix {
        width: 100%;
        min-width: 920px;
        border-collapse: collapse;
        table-layout: fixed;
        font-size: 10.5px;
      }
      table.matrix th, table.matrix td {
        border: 1px solid #dee2e6;
        text-align: center;
        padding: 0;
        height: 18px;
        line-height: 18px;
      }
      table.matrix tr.week-label-row th {
        background: #fff5f5;
        color: #b91c1c;
        font-size: 10.5px;
        font-weight: 600;
        height: 20px;
        line-height: 20px;
        border-bottom: 1px solid #ffc9c9;
      }
      table.matrix tr.day-header-row th {
        background: #b91c1c;
        color: #fff;
        font-size: 10.5px;
        font-weight: 600;
        height: 20px;
        line-height: 20px;
        border-color: #991b1b;
      }
      table.matrix th.hour-head {
        width: 30px;
        background: #f8f9fa !important;
        color: #495057 !important;
        border-color: #dee2e6 !important;
      }
      table.matrix td.hour-cell {
        width: 30px;
        background: #f8f9fa;
        color: #495057;
        font-weight: 600;
        font-size: 10.5px;
        border-right: 2px solid #adb5bd;
      }
      table.matrix .week-sep {
        border-right: 2px solid #868e96 !important;
      }
      table.matrix tr.day-header-row th.week-sep {
        border-right: 2px solid #ffffff !important;
      }
      table.matrix tr.lunch-row td {
        background: #f8f9fa;
      }
      table.matrix td.slot-ok {
        background: var(--subj, #22c55e);
        color: #1a1a1a;
        font-weight: 700;
        font-size: 10px;
        cursor: help;
      }
      table.matrix td.slot-ok:hover { filter: brightness(0.85); }
      table.matrix td.slot-conflict {
        background: #ef4444;
        color: #ffffff;
        font-weight: 800;
        font-size: 10px;
        cursor: help;
      }
      table.matrix td.slot-conflict:hover { background: #dc2626; }

      /* Danh sách môn của phương án đang xem: mỗi môn một dòng, nút × để bỏ môn khỏi lịch. */
      .summary-list { display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; color: #212529; }
      .summary-list:empty { display: none; }
      .subj-rows {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
        gap: 4px 10px;
      }
      .summary-item {
        display: flex; align-items: center; gap: 8px; min-width: 0;
        padding: 5px 6px 5px 8px; border: 1px solid #e9ecef; border-left: 4px solid var(--subj, #adb5bd);
        border-radius: 6px; background: #fff;
      }
      .summary-item:hover { background: #f8f9fa; }
      .subj-dot { width: 12px; height: 12px; border-radius: 3px; display: inline-block; flex: none; background: var(--subj); border: 1px solid rgba(0,0,0,.25); }
      .subj-main { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.35; }
      .subj-name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .subj-sub { font-size: 11.5px; color: #868e96; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
      .summary-item .gv-tag { color: #b91c1c; font-weight: 600; }
      .summary-item .gv-tag.unknown { color: #adb5bd; font-weight: 500; font-style: italic; }
      .subj-remove {
        flex: none; width: 24px; height: 24px; border-radius: 50%; border: 1px solid transparent;
        background: transparent; color: #868e96; font-size: 15px; line-height: 1; cursor: pointer; padding: 0;
      }
      .subj-remove:hover { color: #fff; background: #b91c1c; border-color: #b91c1c; }
      .dropped-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; color: #868e96; }
      .dropped-chip {
        border: 1px dashed #ced4da; background: #f8f9fa; color: #495057; border-radius: 999px;
        padding: 2px 10px; font-size: 11.5px; cursor: pointer;
      }
      .dropped-chip:hover { border-style: solid; border-color: #2b8a3e; color: #2b8a3e; background: #ebfbee; }

      .status-bar { font-size: 11.5px; color: #495057; background: #f8f9fa; padding: 5px 8px; border-radius: 4px; border: 1px solid #dee2e6; }
      .status-bar:empty { display: none; }

      details.tools-drawer {
        border: 1px solid #dee2e6;
        border-radius: 6px;
        background: #f8f9fa;
        overflow: hidden;
      }
      details.tools-drawer > summary {
        padding: 8px 12px;
        font-size: 13px;
        font-weight: 700;
        color: #b91c1c;
        cursor: pointer;
        background: #fff5f5;
        border-bottom: 1px solid #ffe3e3;
        user-select: none;
      }
      input[type="text"], select {
        width: 100%;
        padding: 6px 10px;
        border: 1px solid #ced4da;
        border-radius: 4px;
        font-size: 12.5px;
        color: #212529;
        background: #fff;
        margin-bottom: 6px;
      }

      #filterHint { font-size: 12px; color: #b91c1c; font-weight: 600; }
      #applyFilterBtn { width: auto; padding: 6px 18px; font-size: 12.5px; margin: 0; }




      button.primary { width: 100%; padding: 6px 10px; background: #b91c1c; color: #fff; border: none; border-radius: 4px; font-weight: 600; font-size: 12px; cursor: pointer; }
      button.primary:hover { background: #991b1b; }
      button.primary:disabled { background: #adb5bd; cursor: not-allowed; }
      button.secondary { width: auto; padding: 3px 9px; background: #f8f9fa; color: #495057; border: 1px solid #ced4da; border-radius: 4px; font-size: 11.5px; font-weight: 500; cursor: pointer; }
      button.secondary:hover { background: #e9ecef; }
      button.secondary:disabled { color: #adb5bd; cursor: not-allowed; }

      .data-report-banner {
        margin-top: 8px;
        border: 1px solid #fcc419;
        background: #fff9db;
        color: #92400e;
        border-radius: 6px;
        padding: 6px 10px;
        font-size: 12px;
      }
      .data-report-banner summary {
        cursor: pointer;
        font-weight: 600;
        list-style: none;
      }
      .data-report-list {
        margin: 6px 0 0;
        padding-left: 16px;
        max-height: 150px;
        overflow-y: auto;
        font-size: 11.5px;
      }
      .data-report-list li { margin-bottom: 2px; }
      .unscheduled-tag {
        display: inline-block;
        margin-left: 6px;
        padding: 1px 6px;
        border-radius: 4px;
        font-size: 11px;
        font-weight: 600;
        color: #495057;
        background: #f1f3f5;
        border: 1px solid #dee2e6;
      }
      .diagnosis-card {
        margin-top: 8px;
        border: 1px solid #ffc9c9;
        background: #fff5f5;
        color: #212529;
        border-radius: 6px;
        padding: 8px 10px;
        font-size: 12px;
      }
      .diagnosis-title {
        font-weight: 700;
        color: #b91c1c;
        margin-bottom: 6px;
      }
      .diagnosis-conflicts {
        margin: 0 0 6px;
        padding-left: 16px;
        color: #495057;
        font-size: 11.5px;
      }
      .diagnosis-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 4px 0;
        border-top: 1px solid #ffe3e3;
      }
      .diagnosis-row:first-of-type { border-top: none; }
      .diagnosis-text { flex: 1; min-width: 0; }
      .analysis-panel { border: 1px solid #dee2e6; border-radius: 6px; background: #fff; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
      .analysis-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
      .analysis-title { font-size: 13px; font-weight: 700; color: #212529; }
      .analysis-list {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
        column-gap: 18px;
        row-gap: 0;
        font-size: 12px;
      }
      .analysis-list > .analysis-empty, .analysis-list > .analysis-note { grid-column: 1 / -1; }
      .analysis-empty {
        font-size: 11.5px;
        color: #868e96;
        font-style: italic;
      }
      .analysis-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 3px 0;
        border-bottom: 1px solid #f1f3f5;
      }
      .analysis-name { color: #212529; font-weight: 500; }
      .analysis-meta { color: #868e96; font-size: 11px; margin-left: 4px; font-weight: 400; }
      .analysis-penalty { font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }
      .analysis-penalty.zero { color: #14532d; }
      .analysis-penalty.neg { color: #b91c1c; }
      .priority-bar {
        border: 1px solid #dee2e6;
        border-radius: 6px;
        background: #f8f9fa;
        padding: 8px 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .priority-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .priority-label { font-size: 12.5px; font-weight: 700; color: #212529; white-space: nowrap; }
      .priority-hint { font-size: 11.5px; color: #868e96; }
      #priorityChips { display: flex; flex-wrap: wrap; gap: 5px; }
      #priorityChips:empty { display: none; }
      .priority-chip {
        display: inline-flex; align-items: center; gap: 4px;
        border-radius: 4px; padding: 3px 4px 3px 8px;
        font-size: 12px; font-weight: 600;
        color: #92400e; background: #fff9db; border: 1px solid #fcc419;
      }
      .priority-chip .chip-rank { color: #f59f00; font-weight: 700; }
      .priority-chip button {
        background: transparent; border: none; padding: 0 3px; cursor: pointer;
        color: inherit; font-size: 12px; font-weight: 700; line-height: 1;
      }
      .priority-chip button:hover:not(:disabled) { opacity: 0.6; }
      .priority-chip button:disabled { opacity: 0.25; cursor: default; }
      .nav-bar .star-plan-btn { width: auto; margin: 0; padding: 4px 10px; font-size: 12px; font-weight: 700; color: #92400e; background: #fff9db; border: 1px solid #fcc419; border-radius: 4px; cursor: pointer; white-space: nowrap; }
      .nav-bar .star-plan-btn:hover { background: #fff3bf; }
      .nav-bar .star-plan-btn.on { color: #fff; background: #f59f00; border-color: #f59f00; }

      /* ===== Bộ lọc (thiết kế mới) ===== */
      details.tools-drawer { background: #fff; }
      details.tools-drawer > summary { display: flex; align-items: center; gap: 6px; }
      .fx {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 1px;
        background: #f1f3f5;
        border-bottom: 1px solid #e9ecef;
      }
      /* Đường kẻ giữa các mục là khe 1px của lưới (nền xám), đúng ở mọi số cột. */
      .fx-col { padding: 12px; min-width: 0; display: flex; flex-direction: column; gap: 10px; background: #fff; }
      @container (max-width: 1300px) { .fx { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .subj-pick-actions { display: flex; gap: 6px; margin-top: -4px; }
      .mini-btn { border: 1px solid #ced4da; background: #fff; color: #495057; border-radius: 4px; padding: 2px 9px; font-size: 11.5px; cursor: pointer; }
      .mini-btn:hover:not(:disabled) { background: #f1f3f5; }
      .mini-btn:disabled { opacity: .45; cursor: default; }
      .subj-pick-list { display: flex; flex-direction: column; gap: 2px; max-height: 320px; overflow-y: auto; }
      .subj-pick-empty { font-size: 11.5px; color: #868e96; font-style: italic; }
      .subj-pick {
        display: flex; align-items: center; gap: 8px; padding: 5px 6px; border-radius: 5px; cursor: pointer;
        border-left: 3px solid var(--subj, transparent); font-size: 12.5px;
      }
      .subj-pick:hover { background: #f8f9fa; }
      .subj-pick input { margin: 0; accent-color: #b91c1c; flex: none; }
      .subj-pick-text { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
      .subj-pick-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .subj-pick-code { font-size: 11px; color: #868e96; }
      .subj-pick.off .subj-pick-name { color: #adb5bd; text-decoration: line-through; }
      .subj-pick-seats { font-size: 11px; color: #2b8a3e; white-space: nowrap; }
      .subj-pick-seats.none { color: #b91c1c; }
      @container (max-width: 680px) { .fx { grid-template-columns: minmax(0, 1fr); } }
      .fx-note { font-size: 11px; color: #868e96; line-height: 1.4; }
      .analysis-score { font-weight: 700; color: #1c7ed6; font-size: 12px; }
      .analysis-row.off .analysis-name { color: #adb5bd; }
      .lec-groups { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 6px; max-height: 300px; }
      .lec-group { border: 1px solid #e9ecef; border-radius: 6px; padding: 5px 7px; background: #fcfcfd; max-width: 100%; }
      .lec-group-title { display: flex; align-items: baseline; gap: 5px; flex-wrap: wrap; font-size: 11.5px; font-weight: 700; color: #343a40; margin-bottom: 4px; }
      .lec-count { font-size: 10.5px; font-weight: 600; color: #2b8a3e; background: #ebfbee; border-radius: 4px; padding: 0 5px; white-space: nowrap; }
      .lec-count.warn { color: #e67700; background: #fff4e6; }
      .lec-count.zero { color: #fff; background: #c92a2a; border-radius: 4px; padding: 0 5px; }
      .pill.req { background: #2b8a3e; border-color: #2b8a3e; color: #fff; }
      .lec-legend { font-weight: 700; border-radius: 3px; padding: 0 4px; color: #fff; }
      .lec-legend.req { background: #2b8a3e; }
      .lec-legend.excl { background: #b91c1c; }
      .chip.req { color: #2b8a3e; background: #ebfbee; border-color: #b2f2bb; }
      .pill:disabled { opacity: .35; cursor: not-allowed; text-decoration: line-through; }
      .soft-off { font-size: 10.5px; font-weight: 600; color: #e67700; background: #fff4e6; border-radius: 4px; padding: 1px 5px; flex: none; }
      .fx-title { display: flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 700; color: #212529; flex-wrap: wrap; }
      .fx-title small { font-weight: 500; color: #868e96; font-size: 11px; }
      .fx-step {
        display: inline-flex; align-items: center; justify-content: center;
        width: 20px; height: 20px; border-radius: 50%;
        background: #b91c1c; color: #fff; font-size: 11px; font-weight: 700; flex: none;
      }
      .fx-field { display: flex; flex-direction: column; gap: 5px; }
      .fx-field input[type="text"] { margin: 0; }
      .fx-label { font-size: 11.5px; font-weight: 600; color: #495057; text-transform: uppercase; letter-spacing: 0.02em; }
      .lec-groups { overflow-y: auto; border: 1px solid #f1f3f5; border-radius: 6px; padding: 6px; }
      .lec-groups:empty { display: none; }
      .lec-group-title small { font-weight: 500; color: #868e96; }
      .lec-empty { font-size: 11.5px; color: #868e96; font-style: italic; }

      .pills { display: flex; flex-wrap: wrap; gap: 4px; }
      .pill {
        border: 1px solid #ced4da; background: #fff; color: #495057;
        border-radius: 999px; padding: 3px 10px; font-size: 12px; font-weight: 600;
        cursor: pointer; line-height: 1.4; min-width: 32px; text-align: center;
      }
      .pill:hover { border-color: #adb5bd; background: #f8f9fa; }
      .pill.on { background: #b91c1c; border-color: #b91c1c; color: #fff; }
      .pill.soft.on { background: #1c7ed6; border-color: #1c7ed6; }
      .pill.small { padding: 2px 7px; min-width: 26px; font-size: 11.5px; }

      .fx-switch { display: inline-flex; align-items: center; gap: 8px; font-size: 12.5px; font-weight: 600; cursor: pointer; user-select: none; }
      .fx-switch input { position: absolute; opacity: 0; width: 0; height: 0; }
      .fx-knob { position: relative; width: 32px; height: 18px; border-radius: 999px; background: #ced4da; transition: background .15s; flex: none; }
      .fx-knob::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform .15s; box-shadow: 0 1px 2px rgba(0,0,0,.2); }
      .fx-switch input:checked + .fx-knob { background: #b91c1c; }
      .fx-switch input:checked + .fx-knob::after { transform: translateX(14px); }
      .fx-switch input:focus-visible + .fx-knob { outline: 2px solid #1c7ed6; outline-offset: 2px; }

      .chips { display: flex; flex-wrap: wrap; gap: 4px; }
      .chips:empty { display: none; }
      .chip { display: inline-flex; align-items: center; gap: 3px; border-radius: 4px; padding: 2px 4px 2px 8px; font-size: 11.5px; font-weight: 600; color: #b91c1c; background: #fff5f5; border: 1px solid #ffc9c9; }
      .chip.soft { color: #1864ab; background: #e7f5ff; border-color: #a5d8ff; }
      .chip button { background: none; border: none; cursor: pointer; color: inherit; font-weight: 700; padding: 0 3px; font-size: 12px; }

      .soft-list { display: flex; flex-direction: column; gap: 6px; }
      .soft-item { border: 1px solid #e9ecef; border-radius: 6px; padding: 7px 8px; background: #fff; display: flex; flex-direction: column; gap: 6px; }
      .soft-item.on { border-color: #a5d8ff; background: #f3f9ff; }
      .soft-head { display: flex; align-items: center; gap: 7px; }
      .soft-head label { display: flex; align-items: center; gap: 7px; flex: 1; min-width: 0; cursor: pointer; font-size: 12.5px; font-weight: 600; color: #343a40; }
      .soft-item:not(.on) .soft-head label { color: #868e96; font-weight: 500; }
      .soft-head input[type="checkbox"] { margin: 0; accent-color: #1c7ed6; }
      .soft-rank { font-size: 11px; font-weight: 700; color: #fff; background: #1c7ed6; border-radius: 4px; padding: 1px 5px; flex: none; }
      .soft-move { display: inline-flex; gap: 2px; }
      .soft-move button { border: 1px solid #ced4da; background: #fff; border-radius: 4px; width: 22px; height: 20px; padding: 0; font-size: 10px; cursor: pointer; color: #495057; }
      .soft-move button:disabled { opacity: .35; cursor: default; }
      .soft-body { padding-left: 22px; display: flex; flex-direction: column; gap: 5px; }
      .soft-body input[type="text"] { margin: 0; }
      .soft-note { font-size: 11px; color: #868e96; }

      .fx-footer {
        display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
        padding: 9px 12px; background: #fff;
        position: sticky; bottom: 0; z-index: 1;
      }
      .fx-summary { font-size: 12px; color: #495057; flex: 1 1 180px; min-width: 0; }
      .fx-footer #filterHint { font-size: 12px; color: #b91c1c; font-weight: 600; flex: 1 1 200px; }
      .fx-footer #filterHint:empty { display: none; }
      .fx-footer #applyFilterBtn { width: auto; padding: 8px 22px; font-size: 13px; margin: 0; border-radius: 6px; }
      .fx-footer #undoConstraints { padding: 6px 10px; font-size: 12px; }
    </style>

    <div id="inlineShell">
      <div class="shell-header">
        <h3>PTIT Scheduler</h3>
        <div class="header-right">
          <button id="toggleCollapse" class="header-btn" title="Thu gọn / Mở rộng">Thu gọn ▲</button>
        </div>
      </div>

      <div class="shell-body">
       <div class="main-col">
        <div id="matrixContainer"></div>
        <div class="nav-bar plan-nav">
          <button id="prevPlan">&lt; Trước</button>
          <span id="planInfo">Bấm trực tiếp vào nhóm lớp trong bảng ĐKMH để xem lịch</span>
          <button id="nextPlan">Sau &gt;</button>
          <button id="starPlanBtn" class="star-plan-btn" hidden>☆ Gắn sao phương án này</button>
        </div>
        <div class="analysis-panel">
          <div class="analysis-head"><span class="analysis-title">Phân tích điểm</span><small id="analysisMeta" class="analysis-score"></small></div>
          <div id="analysisList" class="analysis-list">
            <span class="analysis-empty">Bấm nút Lọc hoặc chọn nhóm trên bảng để xem phân tích điểm.</span>
          </div>
        </div>
        <div class="priority-bar">
          <div class="priority-head">
            <span class="priority-label">★ Lớp ưu tiên:</span>
            <span class="priority-hint" id="starHint">Bấm ☆ ở bên phải mỗi dòng trong bảng "Danh sách môn học mở đăng ký" để đưa lớp đó lên đầu bảng. Mỗi môn chỉ gắn sao 1 lớp — gắn sao lớp khác sẽ thay lớp cũ.</span>
            <button id="clearStarsBtn" class="secondary" hidden>Bỏ hết sao</button>
          </div>
          <div id="priorityChips"></div>
        </div>
        <div id="selectedDetails" class="summary-list"></div>
        <div id="diagnosisCard" class="diagnosis-card" hidden></div>

        <div id="dataStatus" class="status-bar" role="status"></div>
        <details id="dataReportBanner" class="data-report-banner" hidden>
          <summary id="dataReportSummary"></summary>
          <ul id="dataReportList" class="data-report-list"></ul>
        </details>
        <div id="tableStatus" class="status-bar" role="status"></div>
       </div>

       <div class="side-col">
        <details class="tools-drawer" open>
          <summary id="filterDrawerSummary">Bộ lọc</summary>
          <div class="fx">
            <section class="fx-col">
              <div class="fx-title"><span class="fx-step">1</span>Môn xếp lịch <small id="subjectPickMeta"></small></div>
              <div class="subj-pick-actions">
                <button type="button" id="pickAllSubjects" class="mini-btn">Tất cả</button>
                <button type="button" id="pickNoSubjects" class="mini-btn">Bỏ hết</button>
              </div>
              <div id="subjectPicker" class="subj-pick-list"></div>
            </section>

            <section class="fx-col">
              <div class="fx-title"><span class="fx-step">2</span>Bắt buộc <small>không đạt sẽ bị loại</small></div>
              <label class="fx-switch"><input type="checkbox" id="onlyAvailable" checked /><span class="fx-knob"></span>Chỉ lớp còn chỗ</label>
              <div class="fx-field">
                <div class="fx-label">Nghỉ hẳn</div>
                <div id="forbiddenDaysPills" class="pills"></div>
              </div>
              <div class="fx-field">
                <div class="fx-label">Tối đa ngày lên trường / tuần</div>
                <div id="maxDaysPills" class="pills"></div>
              </div>
              <div class="fx-field">
                <div class="fx-label">Tối đa tiết / ngày</div>
                <div id="maxPeriodsPills" class="pills"></div>
              </div>
              <div class="fx-note">Buổi tối online (phòng TRANS, từ tiết 13) không tính là lên trường: không tính vào hai giới hạn trên, số tiết trống và số ngày học.</div>
            </section>

            <section class="fx-col">
              <div class="fx-title"><span class="fx-step">3</span>Ưu tiên <small>bật tiêu chí · ▲▼ đổi thứ tự, #1 quan trọng nhất</small></div>
              <div id="softList" class="soft-list"></div>
            </section>

            <section class="fx-col">
              <div class="fx-title"><span class="fx-step">4</span>Giảng viên theo môn
                <small>bắt buộc · bấm tên: <span class="lec-legend req">chỉ học GV này</span> → <span class="lec-legend excl">loại</span> → bỏ chọn</small></div>
              <div id="lecturerBySubject" class="lec-groups"></div>
              <div id="excludeLecturerChips" class="chips"></div>
            </section>

          </div>
          <div class="fx-footer">
            <button id="undoConstraints" class="secondary" title="Hoàn tác thay đổi điều kiện gần nhất">↶ Hoàn tác</button>
            <span id="filterSummaryText" class="fx-summary"></span>
            <span id="filterHint"></span>
            <button id="applyFilterBtn" class="primary">Lọc · Xếp lịch</button>
          </div>
        </details>
       </div>
      </div>
    </div>
  `;

  const $ = (id) => shadow.getElementById(id);

  function findCourseTable() {
    const tables = Array.from(document.querySelectorAll("table"));
    for (const table of tables) {
      if (resolveTableColumns(table, true)) return table;
    }
    return tables.sort((a, b) => b.querySelectorAll("tr").length - a.querySelectorAll("tr").length)[0] || null;
  }

  function findSafeMountAnchor(table) {
    if (!table) return null;
    let node = table;
    while (node.parentElement && node.parentElement !== document.body && node.parentElement.tagName !== "MAIN") {
      const parent = node.parentElement;
      if (parent.matches?.('[class*="Paper"], [class*="Card"], [class*="Container"], section')) {
        node = parent;
        break;
      }
      node = parent;
    }
    return node;
  }

  function isHorizontalContainer(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    const style = getComputedStyle(el);
    if (style.display.includes("flex") && !style.flexDirection.startsWith("column")) return true;
    if (style.display.includes("grid") && style.gridTemplateColumns.trim().split(/\s+/).length > 1) return true;
    return false;
  }

  function findFilterSectionAnchor() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (host.contains(node)) continue;
      if (Core.normalizeText(node.nodeValue).includes("dieu kien loc")) {
        let el = node.parentElement;
        while (el && el.parentElement && el.parentElement !== document.body && el.parentElement.tagName !== "MAIN") {
          const parent = el.parentElement;
          if (
            isHorizontalContainer(parent) ||
            el.getBoundingClientRect().width < 450 ||
            parent.matches?.('[class*="Paper"], [class*="Card"], section, fieldset')
          ) {
            el = parent;
            if (!isHorizontalContainer(el.parentElement) && el.matches?.('[class*="Paper"], [class*="Card"], section, fieldset')) {
              break;
            }
          } else {
            break;
          }
        }
        while (el && el.parentElement && isHorizontalContainer(el.parentElement)) {
          el = el.parentElement;
        }
        if (el && el.parentElement) return el;
      }
    }
    return null;
  }

  function isCourseRegistrationPage() {
    return /^\/course-registration(\/|$)/i.test(location.pathname);
  }

  // Khung của trang chỉ rộng ~1140px: cho extension "tràn" ra gần hết bề ngang cửa sổ.
  // Không đoán bố cục của trang: (1) giới hạn trong vùng nhìn thấy của mọi phần tử cha có cắt phần tràn
  // (overflow khác visible) và của cửa sổ, chừa lề HOST_GUTTER; (2) đặt width rồi đo vị trí thật và chỉnh
  // margin-left cho tới khi mép trái khớp (đúng cả khi phần tử cha căn giữa con bằng flex).
  const HOST_GUTTER = 16;
  const HOST_MAX_WIDTH = 1920;

  // Thanh bên (navbar/sidebar) cố định của trang đè lên nội dung chứ không cắt phần tràn, nên phải tránh riêng:
  // - vùng <main> / AppShell-main trải gần hết cửa sổ: chỉ dùng phần trong padding (Mantine chừa padding đúng bằng bề rộng thanh bên);
  // - mọi thanh bên position fixed/sticky bám mép trái/phải cửa sổ.
  const SIDEBAR_SELECTOR = "nav, aside, header, [class*='AppShell-navbar'], [class*='AppShell-aside'], [class*='Navbar'], [class*='navbar'], [class*='sidebar' i], [class*='Drawer']";

  function hostVisibleBounds() {
    const viewport = document.documentElement.clientWidth;
    let left = 0;
    let right = viewport;
    for (let el = host.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const isShellMain = (el.tagName === "MAIN" || /AppShell-main/.test(el.className || "")) && rect.width >= viewport * 0.9;
      if (isShellMain) {
        left = Math.max(left, rect.left + el.clientLeft + (parseFloat(cs.paddingLeft) || 0));
        right = Math.min(right, rect.left + el.clientLeft + el.clientWidth - (parseFloat(cs.paddingRight) || 0));
      } else if (cs.overflowX !== "visible") {
        left = Math.max(left, rect.left + el.clientLeft);
        right = Math.min(right, rect.left + el.clientLeft + el.clientWidth);
      }
    }
    for (const bar of document.querySelectorAll(SIDEBAR_SELECTOR)) {
      if (bar === host || host.contains(bar) || bar.contains(host)) continue;
      const pos = getComputedStyle(bar).position;
      if (pos !== "fixed" && pos !== "sticky") continue;
      const rect = bar.getBoundingClientRect();
      if (!rect.width || rect.height < window.innerHeight * 0.4) continue; // bỏ qua header ngang / phần tử ẩn
      if (rect.left <= 1 && rect.right < viewport / 2) left = Math.max(left, rect.right + HOST_GUTTER);
      else if (rect.right >= viewport - 1 && rect.left > viewport / 2) right = Math.min(right, rect.left - HOST_GUTTER);
    }
    return { left: Math.max(left, HOST_GUTTER), right: Math.min(right, viewport - HOST_GUTTER) };
  }

  function setHostStyle(prop, value) {
    if (host.style[prop] !== value) host.style[prop] = value;
  }

  function fitHostWidth() {
    if (!host.parentElement) return;
    const bounds = hostVisibleBounds();
    const parentWidth = host.parentElement.clientWidth;
    // Không bao giờ hẹp hơn chỗ trang vốn dành cho extension.
    const width = Math.round(Math.max(Math.min(bounds.right - bounds.left, HOST_MAX_WIDTH), Math.min(parentWidth, bounds.right - bounds.left)));
    const targetLeft = Math.round(bounds.left + (bounds.right - bounds.left - width) / 2);
    setHostStyle("maxWidth", "none");
    setHostStyle("marginRight", "0px");
    setHostStyle("width", `${width}px`);
    for (let i = 0; i < 4; i++) {
      const diff = targetLeft - host.getBoundingClientRect().left;
      if (Math.abs(diff) < 1) break;
      const current = parseFloat(host.style.marginLeft) || 0;
      setHostStyle("marginLeft", `${Math.round(current + diff)}px`);
    }
  }
  window.addEventListener("resize", () => requestAnimationFrame(fitHostWidth));
  // Mở/đóng thanh bên làm vùng nội dung đổi bề ngang mà không có sự kiện resize của cửa sổ.
  let observedHostParent = null;
  const hostParentObserver = typeof ResizeObserver === "function"
    ? new ResizeObserver(() => requestAnimationFrame(fitHostWidth))
    : null;
  function watchHostParent() {
    if (!hostParentObserver || host.parentElement === observedHostParent) return;
    if (observedHostParent) hostParentObserver.unobserve(observedHostParent);
    observedHostParent = host.parentElement;
    if (observedHostParent) hostParentObserver.observe(observedHostParent);
  }

  function mountHost() {
    placeHost();
    watchHostParent();
    fitHostWidth();
  }

  function placeHost() {
    if (!isCourseRegistrationPage()) {
      if (host.parentElement) host.remove();
      return;
    }
    const filterAnchor = findFilterSectionAnchor();
    if (filterAnchor && filterAnchor.parentElement) {
      if (host.nextElementSibling === filterAnchor && host.parentElement === filterAnchor.parentElement) return;
      filterAnchor.parentElement.insertBefore(host, filterAnchor);
      return;
    }
    const table = findCourseTable();
    const anchor = findSafeMountAnchor(table);
    if (anchor && anchor.parentElement) {
      if (host.nextElementSibling === anchor && host.parentElement === anchor.parentElement) return;
      anchor.parentElement.insertBefore(host, anchor);
      return;
    }
    const main = document.querySelector("main") || document.body;
    if (host.parentElement !== main) main.prepend(host);
  }

  $("toggleCollapse").addEventListener("click", () => {
    isCollapsed = !isCollapsed;
    $("inlineShell").classList.toggle("collapsed", isCollapsed);
    $("toggleCollapse").textContent = isCollapsed ? "Mở rộng ▼" : "Thu gọn ▲";
  });

  // ===== Lớp ưu tiên: gắn sao từng dòng (lớp tín chỉ) của bảng ĐKMH =====
  const STAR_CLASS = "ptit-star-btn";

  function saveStars() {
    chrome.storage.local.set({ starredGroups: starredKeys });
  }

  // Mỗi môn chỉ được gắn sao 1 lớp: gắn sao lớp khác của cùng môn sẽ thay lớp cũ (giữ nguyên thứ hạng ★).
  const starSubject = (key) => String(key).split("|")[0];

  function withStar(list, key) {
    const i = list.findIndex((k) => starSubject(k) === starSubject(key));
    if (i < 0) return list.concat(key);
    const next = list.slice();
    next[i] = key;
    return next;
  }

  function onePerSubject(list) {
    const seen = new Set();
    return list.filter((k) => !seen.has(starSubject(k)) && seen.add(starSubject(k)));
  }

  function toggleStar(key) {
    const wasStarred = starredKeys.includes(key);
    starredKeys = wasStarred ? starredKeys.filter((k) => k !== key) : withStar(starredKeys, key);
    saveStars();
    renderPriorityChips();
    reorderTableRows(!wasStarred);
  }

  function moveStar(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= starredKeys.length) return;
    [starredKeys[index], starredKeys[target]] = [starredKeys[target], starredKeys[index]];
    saveStars();
    renderPriorityChips();
    reorderTableRows(true);
  }

  function starLabel(key) {
    const [ma, nhom, to] = key.split("|");
    const raw = rawNhomTo.find((g) => g.ma_mon === ma && g.nhom_to === nhom && (g.to || "") === (to || ""));
    const name = raw?.ten_mon ? ` ${raw.ten_mon}` : "";
    return `${ma}${name} · Nhóm ${nhom}${to ? ` · Tổ ${to}` : ""}`;
  }

  function renderPriorityChips() {
    const wrap = $("priorityChips");
    wrap.replaceChildren();
    $("clearStarsBtn").hidden = starredKeys.length === 0;
    updateStarPlanBtn();
    starredKeys.forEach((key, idx) => {
      const chip = document.createElement("span");
      chip.className = "priority-chip";
      const rank = document.createElement("span");
      rank.className = "chip-rank";
      rank.textContent = `★${idx + 1}`;
      const label = document.createElement("span");
      label.textContent = starLabel(key);

      const mkBtn = (text, title, onClick, disabled = false) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = text;
        b.title = title;
        b.disabled = disabled;
        b.addEventListener("click", onClick);
        return b;
      };
      chip.append(
        rank, label,
        mkBtn("‹", "Đẩy lên trước", () => moveStar(idx, -1), idx === 0),
        mkBtn("›", "Đẩy ra sau", () => moveStar(idx, 1), idx === starredKeys.length - 1),
        mkBtn("×", "Bỏ sao", () => toggleStar(key))
      );
      wrap.appendChild(chip);
    });
  }

  // ----- Gắn sao cả phương án đang xem trên ma trận -----
  let shownPlanGroups = [];

  function rowKeyExists(key) {
    const [ma, nhom, to] = key.split("|");
    return !rawNhomTo.length || rawNhomTo.some((g) => g.ma_mon === ma && g.nhom_to === nhom && (g.to || "") === (to || ""));
  }

  function groupRowKeys(g) {
    const ids = Array.isArray(g.sourceIds) && g.sourceIds.length
      ? g.sourceIds
      : [`${g.ma_mon}|${g.nhom_to}|${g.to || ""}`];
    return ids.filter(rowKeyExists);
  }

  // Mọi dòng của bảng thuộc phương án (nhóm lý thuyết + tổ thực hành) — dùng để tô xanh.
  function planStarKeys(groups) {
    const keys = [];
    for (const g of groups || []) for (const id of groupRowKeys(g)) if (!keys.includes(id)) keys.push(id);
    return keys;
  }

  // Lớp để gắn sao: 1 lớp mỗi môn — ưu tiên dòng tổ thực hành (dòng đăng ký), nếu không có thì dòng nhóm.
  function planStarChoiceKeys(groups) {
    const keys = [];
    for (const g of groups || []) {
      const ids = groupRowKeys(g);
      const key = ids[ids.length - 1];
      if (key && !keys.some((k) => starSubject(k) === starSubject(key))) keys.push(key);
    }
    return keys;
  }

  function updateStarPlanBtn() {
    const btn = $("starPlanBtn");
    const keys = planStarChoiceKeys(shownPlanGroups);
    btn.hidden = keys.length === 0;
    const all = keys.length > 0 && keys.every((k) => starredKeys.includes(k));
    btn.classList.toggle("on", all);
    btn.textContent = all ? "★ Bỏ sao phương án này" : "☆ Gắn sao phương án này";
    btn.title = all
      ? "Bỏ sao các lớp của phương án đang xem (các dòng trở về vị trí cũ trong bảng)"
      : `Gắn sao ${keys.length} lớp của phương án đang xem để đưa lên đầu bảng ĐKMH`;
  }

  $("starPlanBtn").addEventListener("click", () => {
    const keys = planStarChoiceKeys(shownPlanGroups);
    if (!keys.length) return;
    const all = keys.every((k) => starredKeys.includes(k));
    starredKeys = all
      ? starredKeys.filter((k) => !keys.includes(k))
      : keys.reduce((list, k) => withStar(list, k), starredKeys);
    saveStars();
    renderPriorityChips();
    reorderTableRows(!all);
  });

  $("clearStarsBtn").addEventListener("click", () => {
    starredKeys = [];
    saveStars();
    renderPriorityChips();
    reorderTableRows();
  });

  // Nút sao gắn vào ô cuối của mỗi dòng (bên phải). Bắt click ở pha capture và chặn lan truyền
  // để trang không coi đó là bấm vào dòng / tick ô CHỌN.
  function stopStarEvent(e) {
    if (!(e.target instanceof Element) || !e.target.closest("." + STAR_CLASS)) return;
    e.stopPropagation();
    if (e.type === "click") {
      e.preventDefault();
      const key = e.target.closest("." + STAR_CLASS).dataset.key;
      if (key) toggleStar(key);
    }
  }
  for (const type of ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "dblclick"]) {
    window.addEventListener(type, stopStarEvent, true);
  }

  function ensureStarButton(tr, key, starred) {
    const cell = tr.cells[tr.cells.length - 1];
    if (!cell) return;
    let btn = cell.querySelector(":scope > ." + STAR_CLASS);
    if (!btn) {
      btn = document.createElement("span");
      btn.className = STAR_CLASS;
      btn.setAttribute("role", "button");
      btn.style.cssText = "position:absolute;right:6px;top:50%;transform:translateY(-50%);font-size:20px;line-height:1;cursor:pointer;user-select:none;z-index:2;padding:2px 4px;";
      if (getComputedStyle(cell).position === "static") cell.style.position = "relative";
      if (!cell.style.paddingRight) cell.style.paddingRight = "34px";
      cell.appendChild(btn);
    }
    if (btn.dataset.key !== key) btn.dataset.key = key;
    const text = starred ? "★" : "☆";
    if (btn.textContent !== text) {
      btn.textContent = text;
      btn.style.color = starred ? "#f59f00" : "#adb5bd";
      btn.title = starred ? "Bỏ ưu tiên lớp này" : "Ưu tiên lớp này (đưa lên đầu bảng)";
    }
  }


  const weightLabels = {
    avoidPeriods: "Tránh tiết", weekend: "Nghỉ cuối tuần",
    gaps: "Ít tiết trống", daysOnCampus: "Học ít ngày", halfDays: "Ít buổi học", daysOff: "Ngày muốn nghỉ"
  };


  const DAY_OPTIONS = [[2, "T2"], [3, "T3"], [4, "T4"], [5, "T5"], [6, "T6"], [7, "T7"], [8, "CN"]];
  const MAX_DAYS_OPTIONS = [null, 2, 3, 4, 5, 6];
  // PTIT học theo buổi 2–4 tiết: các mức theo số buổi (4 = một buổi, 8 = hai buổi).
  const MAX_PERIODS_OPTIONS = [null, 4, 6, 8, 10];
  const SOFT_DEFS = [
    { key: "gaps", label: "Ít tiết trống giữa buổi" },
    { key: "daysOnCampus", label: "Học ít ngày nhất trong tuần" },
    { key: "halfDays", label: "Học ít buổi nhất (sáng / chiều)", note: "Buổi sáng = tiết 1–6, buổi chiều = tiết 7–12. Buổi tối online (TRANS) không tính." },
    { key: "daysOff", label: "Ưu tiên nghỉ thứ", note: "Chọn các thứ muốn được nghỉ:" },
    { key: "avoidPeriods", label: "Tránh tiết", note: "Chọn các tiết muốn tránh:" }
  ];
  const SOFT_KEYS = new Set(SOFT_DEFS.map((d) => d.key));
  const FILTER_STORAGE_KEY = "filterSettings";
  let filterSettingsLoaded = false;
  let lastSavedFilter = "";
  let autoSolveTimer = 0;

  function makePill(text, on, onClick, extraClass = "") {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `pill ${extraClass}${on ? " on" : ""}`.trim();
    b.textContent = text;
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.addEventListener("click", onClick);
    return b;
  }

  function makeChip(text, onRemove, extraClass = "") {
    const chip = document.createElement("span");
    chip.className = `chip ${extraClass}`.trim();
    const label = document.createElement("span");
    label.textContent = text;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "×";
    btn.title = "Bỏ";
    btn.addEventListener("click", onRemove);
    chip.append(label, btn);
    return chip;
  }

  // Mọi thay đổi điều kiện: lưu hoàn tác → đổi → tính lại trọng số → vẽ lại → tự xếp lịch lại.
  function changeConstraints(mutator) {
    saveUndo();
    mutator();
    syncSoftWeightsFromOrder();
    markFilterDirty();
    scheduleAutoSolve();
  }

  function scheduleAutoSolve(delay = 450) {
    clearTimeout(autoSolveTimer);
    if (!courseCatalog.length || !getAllTaggedSubjectCodes().length) return;
    $("filterHint").textContent = "Đang cập nhật…";
    autoSolveTimer = setTimeout(() => runFilterSolve(), delay);
  }

  function withCurrent(options, current) {
    if (!current || options.includes(current)) return options;
    return [null, ...options.slice(1).concat(current).sort((x, y) => x - y)];
  }

  // ----- Giảng viên theo từng môn: { [mã môn]: [tên GV] } -----
  function lecList(map, code) {
    return Array.isArray(map?.[code]) ? map[code] : [];
  }

  function setLec(map, code, name, on) {
    const set = new Set(lecList(map, code));
    if (on) set.add(name); else set.delete(name);
    if (set.size) map[code] = [...set]; else delete map[code];
  }

  function lecturerState(code, name) {
    if (lecList(constraintsState.hard.excludeLecturersBy, code).includes(name)) return "excl";
    if (lecList(constraintsState.hard.requireLecturersBy, code).includes(name)) return "req";
    return "";
  }

  // Bấm tên GV: bỏ chọn → ưu tiên (xanh) → loại (đỏ) → bỏ chọn. Chỉ áp dụng cho đúng môn đó.
  // Bấm tên GV: bỏ chọn → bắt buộc (xanh, chỉ chọn nhóm của GV này) → loại (đỏ) → bỏ chọn.
  // Cả hai đều là điều kiện bắt buộc và chỉ áp dụng cho đúng môn đó.
  function cycleLecturer(code, name) {
    changeConstraints(() => {
      const hard = constraintsState.hard;
      hard.excludeLecturersBy ||= {};
      hard.requireLecturersBy ||= {};
      const state = lecturerState(code, name);
      setLec(hard.requireLecturersBy, code, name, state === "");
      setLec(hard.excludeLecturersBy, code, name, state === "req");
    });
  }

  function clearLecturer(code, name) {
    changeConstraints(() => {
      setLec(constraintsState.hard.excludeLecturersBy ||= {}, code, name, false);
      setLec(constraintsState.hard.requireLecturersBy ||= {}, code, name, false);
    });
  }

  // Số nhóm của môn còn qua được các điều kiện bắt buộc (không tính nhóm đã ghim).
  function countAllowedGroups(course) {
    const hard = { ...constraintsState.hard, pinnedGroups: [], mustInclude: [] };
    const groups = course.groups.filter((g) => g.complete);
    return { ok: groups.filter((g) => Core.hardAllows(g, hard)).length, total: groups.length };
  }

  function renderHardControls() {
    const hard = constraintsState.hard;
    $("onlyAvailable").checked = Boolean(hard.onlyAvailable);

    const days = $("forbiddenDaysPills");
    days.replaceChildren();
    for (const [val, label] of DAY_OPTIONS) {
      const on = (hard.forbiddenDays || []).includes(val);
      days.appendChild(makePill(label, on, () => changeConstraints(() => {
        const set = new Set(hard.forbiddenDays || []);
        if (set.has(val)) set.delete(val); else set.add(val);
        hard.forbiddenDays = [...set].sort((x, y) => x - y);
      })));
    }

    const maxDays = $("maxDaysPills");
    maxDays.replaceChildren();
    for (const n of withCurrent(MAX_DAYS_OPTIONS, hard.maxDaysPerWeek)) {
      const on = n === null ? !hard.maxDaysPerWeek : hard.maxDaysPerWeek === n;
      maxDays.appendChild(makePill(n === null ? "Không giới hạn" : String(n), on, () => changeConstraints(() => {
        if (n === null || hard.maxDaysPerWeek === n) delete hard.maxDaysPerWeek;
        else hard.maxDaysPerWeek = n;
      }), "small"));
    }

    const maxPeriods = $("maxPeriodsPills");
    maxPeriods.replaceChildren();
    for (const n of withCurrent(MAX_PERIODS_OPTIONS, hard.maxPeriodsPerDay)) {
      const on = n === null ? !hard.maxPeriodsPerDay : hard.maxPeriodsPerDay === n;
      const pill = makePill(n === null ? "Không giới hạn" : String(n), on, () => changeConstraints(() => {
        if (n === null || hard.maxPeriodsPerDay === n) delete hard.maxPeriodsPerDay;
        else hard.maxPeriodsPerDay = n;
      }), "small");
      if (n) pill.title = n % 4 === 0 ? `${n / 4} buổi` : `${n} tiết`;
      maxPeriods.appendChild(pill);
    }

    renderLecturerGroups();
  }

  function renderLecturerGroups() {
    const wrap = $("lecturerBySubject");
    const chips = $("excludeLecturerChips");
    wrap.replaceChildren();
    chips.replaceChildren();
    const shown = new Set();
    const codes = courseCatalog.length ? getAllTaggedSubjectCodes() : [];
    const nameOf = new Map(uniqueSubjects.map((sub) => [sub.ma, sub.ten]));

    for (const code of [...codes].sort((a, b) => a.localeCompare(b))) {
      const course = courseCatalog.find((c) => c.courseId === code);
      if (!course) continue;
      const counts = new Map();
      for (const g of course.groups) {
        for (const name of g.lecturers || []) counts.set(name, (counts.get(name) || 0) + 1);
      }

      const group = document.createElement("div");
      group.className = "lec-group";
      const title = document.createElement("div");
      title.className = "lec-group-title";
      title.append(document.createTextNode(code));
      const sub = document.createElement("small");
      sub.textContent = nameOf.get(code) || course.name || "";
      const { ok, total } = countAllowedGroups(course);
      const count = document.createElement("span");
      count.className = "lec-count" + (ok === 0 ? " zero" : ok <= 2 ? " warn" : "");
      count.textContent = ok === 0 ? "không còn nhóm nào" : `còn ${ok}/${total} nhóm`;
      count.title = "Số nhóm của môn còn thỏa các điều kiện bắt buộc (② và GV bắt buộc/bị loại)";
      title.append(sub, count);

      const pills = document.createElement("div");
      pills.className = "pills";
      const names = [...counts.keys()].sort((a, b) => a.localeCompare(b, "vi"));
      for (const name of names) {
        shown.add(`${code}|${name}`);
        const state = lecturerState(code, name);
        const pill = makePill(name, state === "excl", () => cycleLecturer(code, name), "small" + (state === "req" ? " req" : ""));
        const stateText = state === "req" ? " · bắt buộc học GV này" : state === "excl" ? " · đang loại" : "";
        pill.title = `${name} — dạy ${counts.get(name)} nhóm của ${code}${stateText}`;
        pills.appendChild(pill);
      }
      if (!names.length) {
        const empty = document.createElement("span");
        empty.className = "lec-empty";
        empty.textContent = "Chưa rõ giảng viên";
        pills.appendChild(empty);
      }
      group.append(title, pills);
      wrap.appendChild(group);
    }

    // GV đã chọn bắt buộc/loại nhưng môn đó không còn trong bảng ĐKMH: vẫn hiện để bỏ được.
    const leftovers = [
      ...Object.entries(constraintsState.hard.excludeLecturersBy || {}).flatMap(([code, list]) => list.map((name) => ({ code, name, cls: "" }))),
      ...Object.entries(constraintsState.hard.requireLecturersBy || {}).flatMap(([code, list]) => list.map((name) => ({ code, name, cls: "req" })))
    ];
    for (const { code, name, cls } of leftovers) {
      if (shown.has(`${code}|${name}`)) continue;
      chips.appendChild(makeChip(`${cls ? "Chỉ GV" : "Loại"} ${name} (${code})`, () => clearLecturer(code, name), cls));
    }
  }

  function softInactiveReason(key) {
    const soft = constraintsState.soft;
    if (key === "avoidPeriods") return "chưa chọn tiết";
    if (key === "daysOff") return (soft.preferDaysOff || []).length ? "đã nghỉ hẳn ở ②" : "chưa chọn thứ";
    return "không tác dụng";
  }

  function renderSoftControls() {
    const list = $("softList");
    list.replaceChildren();
    const soft = constraintsState.soft;
    const forbidden = new Set(constraintsState.hard.forbiddenDays || []);
    const ordered = softPriorityOrder.filter((k) => SOFT_KEYS.has(k));
    const active = activeSoftOrder();
    const defs = [
      ...ordered.map((k) => SOFT_DEFS.find((d) => d.key === k)),
      ...SOFT_DEFS.filter((d) => !ordered.includes(d.key))
    ];
    for (const def of defs) {
      const idx = ordered.indexOf(def.key);
      const on = idx >= 0;
      const rankIdx = active.indexOf(def.key);
      const item = document.createElement("div");
      item.className = "soft-item" + (on ? " on" : "");

      const head = document.createElement("div");
      head.className = "soft-head";
      const label = document.createElement("label");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = on;
      cb.addEventListener("change", () => changeConstraints(() => {
        if (cb.checked) { if (!softPriorityOrder.includes(def.key)) softPriorityOrder.push(def.key); }
        else softPriorityOrder = softPriorityOrder.filter((k) => k !== def.key);
      }));
      const text = document.createElement("span");
      text.textContent = def.label;
      label.append(cb, text);
      head.appendChild(label);
      if (on) {
        if (rankIdx >= 0) {
          const rank = document.createElement("span");
          rank.className = "soft-rank";
          rank.textContent = `#${rankIdx + 1}`;
          head.appendChild(rank);
        } else {
          const off = document.createElement("span");
          off.className = "soft-off";
          off.textContent = `chưa tính · ${softInactiveReason(def.key)}`;
          off.title = "Tiêu chí này chưa có tác dụng nên không chiếm trọng số của các tiêu chí khác";
          head.appendChild(off);
        }
        const move = document.createElement("span");
        move.className = "soft-move";
        const up = document.createElement("button");
        up.type = "button"; up.textContent = "▲"; up.title = "Tăng độ ưu tiên"; up.disabled = idx === 0;
        up.addEventListener("click", () => moveSoftPriority(softPriorityOrder.indexOf(def.key), -1));
        const down = document.createElement("button");
        down.type = "button"; down.textContent = "▼"; down.title = "Giảm độ ưu tiên"; down.disabled = idx === ordered.length - 1;
        down.addEventListener("click", () => moveSoftPriority(softPriorityOrder.indexOf(def.key), 1));
        move.append(up, down);
        head.appendChild(move);
      }
      item.appendChild(head);

      if (on && def.note) {
        const body = document.createElement("div");
        body.className = "soft-body";
        const note = document.createElement("div");
        note.className = "soft-note";
        note.textContent = def.note;
        body.appendChild(note);
        if (def.key === "avoidPeriods") {
          const pills = document.createElement("div");
          pills.className = "pills";
          for (let p = 1; p <= 14; p++) {
            const h = periodToHour(p);
            const activeP = (soft.avoidPeriods || []).includes(p);
            const pill = makePill(String(p), activeP, () => changeConstraints(() => {
              const set = new Set(soft.avoidPeriods || []);
              if (set.has(p)) set.delete(p); else set.add(p);
              soft.avoidPeriods = [...set].sort((x, y) => x - y);
            }), "soft small");
            if (h != null) pill.title = `Tiết ${p} (${h}h)`;
            pills.appendChild(pill);
          }
          body.appendChild(pills);
        } else if (def.key === "daysOff") {
          const pills = document.createElement("div");
          pills.className = "pills";
          const weekendOn = [7, 8].every((d) => (soft.preferDaysOff || []).includes(d));
          const weekendPill = makePill("Cuối tuần", weekendOn, () => changeConstraints(() => {
            const set = new Set(soft.preferDaysOff || []);
            for (const d of [7, 8]) { if (weekendOn) set.delete(d); else set.add(d); }
            soft.preferDaysOff = [...set].sort((x, y) => x - y);
          }), "soft small");
          weekendPill.title = "Chọn nhanh T7 + CN";
          pills.appendChild(weekendPill);
          for (const [val, lbl] of DAY_OPTIONS) {
            const activeD = (soft.preferDaysOff || []).includes(val);
            const pill = makePill(lbl, activeD, () => changeConstraints(() => {
              const set = new Set(soft.preferDaysOff || []);
              if (set.has(val)) set.delete(val); else set.add(val);
              soft.preferDaysOff = [...set].sort((x, y) => x - y);
            }), "soft small");
            if (forbidden.has(val)) {
              pill.disabled = true;
              pill.title = `${lbl} đã chọn "Nghỉ hẳn" ở ② — không cần ưu tiên nữa`;
            }
            pills.appendChild(pill);
          }
          body.appendChild(pills);
        }
        item.appendChild(body);
      }
      list.appendChild(item);
    }
  }

  function snapshotState() {
    return {
      constraints: structuredClone(constraintsState),
      softOrder: [...softPriorityOrder],
      webSelectedGroups: structuredClone(webSelectedGroups),
      pinned: [...pinnedSubjectCodes],
      dropped: [...droppedSubjectCodes]
    };
  }

  function saveUndo() {
    undoStates.push(snapshotState());
    if (undoStates.length > 10) undoStates.shift();
  }

  // Môn được xếp lịch = các môn đang hiện trong bảng ĐKMH (theo ĐIỀU KIỆN LỌC của trang)
  // + môn của các dòng đã bấm, trừ các môn tạm bỏ qua.
  // Mọi môn có thể xếp (bảng ĐKMH + môn của các dòng đã bấm), kể cả môn đang bỏ tick ở ①.
  function getCandidateSubjectCodes() {
    const known = new Set(uniqueSubjects.map((s) => s.ma));
    const fromTable = tableSubjects.codes ? [...tableSubjects.codes].filter((c) => !known.size || known.has(c)) : [];
    return Array.from(new Set([...fromTable, ...webSelectedGroups.map((g) => g.ma_mon)]));
  }

  function getAllTaggedSubjectCodes() {
    return getCandidateSubjectCodes().filter((c) => !droppedSubjectCodes.has(c));
  }

  function markFilterDirty(message = "Bấm Lọc · Xếp lịch để áp dụng") {
    constraintsState.hard.mustInclude = getAllTaggedSubjectCodes();
    renderConstraints();
    $("filterHint").textContent = getAllTaggedSubjectCodes().length ? message : "";
  }

  function renderManualPreview() {
    validSchedules = [];
    currentPlanIndex = 0;
    constraintsState.hard.mustInclude = getAllTaggedSubjectCodes();
    renderConstraints();
    const pinnedGroups = resolvePinnedGroupsFromCatalog();
    if (!pinnedGroups.length) {
      renderMatrix([]);
      $("planInfo").textContent = "Bấm trực tiếp vào nhóm lớp trong bảng ĐKMH hoặc bấm Lọc";
      renderDetailsList([]);
      renderAnalysis([], null);
      $("filterHint").textContent = getAllTaggedSubjectCodes().length ? "Bấm nút Lọc để xếp lịch tự động" : "";
      return;
    }
    const conflictCells = renderMatrix(pinnedGroups);
    $("planInfo").textContent = conflictCells > 0
      ? `Đang hiển thị ${pinnedGroups.length} nhóm đã bấm · TRÙNG ${conflictCells} ô`
      : `Đang hiển thị ${pinnedGroups.length} nhóm đã bấm trên bảng PTIT`;
    renderDetailsList(pinnedGroups);
    renderAnalysis(pinnedGroups, null);
    $("filterHint").textContent = "Bấm Lọc · Xếp lịch để máy xếp lịch tối ưu";
  }

  function moveSoftPriority(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= softPriorityOrder.length) return;
    saveUndo();
    [softPriorityOrder[index], softPriorityOrder[target]] = [softPriorityOrder[target], softPriorityOrder[index]];
    syncSoftWeightsFromOrder();
    markFilterDirty();
    scheduleAutoSolve();
  }

  function renderSubjectPicker() {
    const list = $("subjectPicker");
    if (!list) return;
    list.replaceChildren();
    const codes = getCandidateSubjectCodes().sort((a, b) => a.localeCompare(b));
    const chosen = codes.filter((c) => !droppedSubjectCodes.has(c)).length;
    $("subjectPickMeta").textContent = codes.length ? `đã chọn ${chosen}/${codes.length} môn` : "";
    $("pickAllSubjects").disabled = chosen === codes.length;
    $("pickNoSubjects").disabled = chosen === 0;
    if (!codes.length) {
      const empty = document.createElement("span");
      empty.className = "subj-pick-empty";
      empty.textContent = "Chưa thấy môn nào trong bảng ĐKMH — chọn ĐIỀU KIỆN LỌC trên trang.";
      list.appendChild(empty);
      return;
    }
    const info = new Map(uniqueSubjects.map((sub) => [sub.ma, sub]));
    for (const code of codes) {
      const sub = info.get(code);
      const on = !droppedSubjectCodes.has(code);
      const row = document.createElement("label");
      row.className = "subj-pick" + (on ? "" : " off");
      const color = subjectColors.get(code);
      if (color) row.style.setProperty("--subj", color);
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = on;
      box.addEventListener("change", () => setSubjectsSelected([code], box.checked));
      const text = document.createElement("span");
      text.className = "subj-pick-text";
      const name = document.createElement("span");
      name.className = "subj-pick-name";
      name.textContent = sub?.ten || code;
      name.title = `${code} · ${sub?.ten || ""}`;
      const codeEl = document.createElement("span");
      codeEl.className = "subj-pick-code";
      codeEl.textContent = `${code}${sub?.tc ? ` · ${sub.tc} TC` : ""}`;
      text.append(name, codeEl);
      row.append(box, text);
      if (sub) {
        const seats = document.createElement("span");
        seats.className = "subj-pick-seats" + (sub.availableGroups ? "" : " none");
        seats.textContent = `${sub.availableGroups}/${sub.groupCount} nhóm còn chỗ`;
        row.appendChild(seats);
      }
      list.appendChild(row);
    }
  }

  function renderConstraints() {
    renderSubjectPicker();
    renderHardControls();
    renderSoftControls();

    // Đếm theo loại điều kiện (nghỉ 3 thứ vẫn là 1 điều kiện "Nghỉ hẳn").
    const hard = constraintsState.hard;
    const excludedLecturers = Object.values(hard.excludeLecturersBy || {}).some((v) => v.length);
    const requiredLecturers = Object.values(hard.requireLecturersBy || {}).some((v) => v.length);
    const hardCount = [hard.onlyAvailable, (hard.forbiddenDays || []).length, hard.maxDaysPerWeek, hard.maxPeriodsPerDay, excludedLecturers, requiredLecturers]
      .filter(Boolean).length;
    const softCount = activeSoftOrder().length;
    const parts = [];
    if (hardCount) parts.push(`${hardCount} bắt buộc`);
    if (softCount) parts.push(`${softCount} ưu tiên`);
    const summary = $("filterDrawerSummary");
    if (summary) summary.textContent = parts.length ? `Bộ lọc (${parts.join(" · ")})` : "Bộ lọc";

    const subjects = getAllTaggedSubjectCodes();
    const bits = [];
    if (subjects.length) bits.push(`Xếp lịch cho ${subjects.length} môn trong bảng ĐKMH${tableSubjects.filter ? ` (${tableSubjects.filter})` : ""}`);
    if (droppedSubjectCodes.size) bits.push(`bỏ ${droppedSubjectCodes.size} môn`);
    if (tableSubjects.partial) bits.push("bảng đang phân trang — chọn Số dòng: Tất cả để đủ môn");
    const summaryText = $("filterSummaryText");
    summaryText.textContent = subjects.length ? bits.join(" · ")
      : getCandidateSubjectCodes().length ? "Chưa chọn môn nào — tick môn ở mục ① Môn xếp lịch."
      : "Chưa thấy môn nào trong bảng ĐKMH — chọn ĐIỀU KIỆN LỌC trên trang.";
    summaryText.title = subjects.join(", ");
    $("undoConstraints").disabled = !undoStates.length;
    saveFilterSettings();
  }

  // ----- Lưu / khôi phục bộ lọc giữa các lần mở trang -----
  function saveFilterSettings() {
    if (!filterSettingsLoaded) return;
    const h = constraintsState.hard, s = constraintsState.soft;
    const data = {
      v: 1,
      order: softPriorityOrder.filter((k) => SOFT_KEYS.has(k)),
      hard: {
        onlyAvailable: Boolean(h.onlyAvailable),
        forbiddenDays: h.forbiddenDays || [],
        maxDaysPerWeek: h.maxDaysPerWeek || null,
        maxPeriodsPerDay: h.maxPeriodsPerDay || null,
        excludeLecturersBy: h.excludeLecturersBy || {},
        requireLecturersBy: h.requireLecturersBy || {}
      },
      soft: {
        avoidPeriods: s.avoidPeriods || [],
        preferDaysOff: s.preferDaysOff || []
      }
    };
    const json = JSON.stringify(data);
    if (json === lastSavedFilter) return;
    lastSavedFilter = json;
    chrome.storage.local.set({ [FILTER_STORAGE_KEY]: data });
  }

  function restoreFilterSettings(data) {
    if (!data || typeof data !== "object") return;
    const ints = (arr, lo, hi) => Array.isArray(arr)
      ? [...new Set(arr.filter((n) => Number.isInteger(n) && n >= lo && n <= hi))].sort((a, b) => a - b)
      : [];
    const intOrNull = (n, lo, hi) => (Number.isInteger(n) && n >= lo && n <= hi ? n : null);
    const lecMap = (m) => {
      const out = {};
      if (m && typeof m === "object" && !Array.isArray(m)) {
        for (const [code, names] of Object.entries(m)) {
          const list = Array.isArray(names) ? [...new Set(names.filter((x) => typeof x === "string" && x))] : [];
          if (list.length) out[code] = list;
        }
      }
      return out;
    };
    const h = data.hard || {}, s = data.soft || {};
    const hard = constraintsState.hard, soft = constraintsState.soft;
    hard.onlyAvailable = h.onlyAvailable !== false;
    hard.forbiddenDays = ints(h.forbiddenDays, 2, 8);
    const maxDays = intOrNull(h.maxDaysPerWeek, 1, 7);
    if (maxDays) hard.maxDaysPerWeek = maxDays; else delete hard.maxDaysPerWeek;
    const maxPeriods = intOrNull(h.maxPeriodsPerDay, 1, 14);
    if (maxPeriods) hard.maxPeriodsPerDay = maxPeriods; else delete hard.maxPeriodsPerDay;
    hard.excludeLecturersBy = lecMap(h.excludeLecturersBy);
    soft.avoidPeriods = ints(s.avoidPeriods, 1, 14);
    soft.preferDaysOff = ints(s.preferDaysOff, 2, 8);
    // Bản cũ lưu GV "ưu tiên" (xanh) ở soft.preferLecturersBy: nay là bắt buộc.
    hard.requireLecturersBy = lecMap(h.requireLecturersBy || s.preferLecturersBy);
    soft.preferLecturersBy = {};
    if (Array.isArray(data.order)) softPriorityOrder = [...new Set(data.order.filter((k) => SOFT_KEYS.has(k)))];
    syncSoftWeightsFromOrder();
  }

  $("undoConstraints").onclick = () => {
    if (!undoStates.length) return;
    const prev = undoStates.pop();
    const pinsChanged = JSON.stringify(prev.webSelectedGroups) !== JSON.stringify(webSelectedGroups);
    constraintsState = prev.constraints;
    softPriorityOrder = prev.softOrder;
    webSelectedGroups = prev.webSelectedGroups;
    pinnedSubjectCodes = new Set(prev.pinned);
    droppedSubjectCodes = new Set(prev.dropped);
    if (pinsChanged) chrome.storage.local.set({ webSelectedGroups });
    syncSoftWeightsFromOrder();
    updateDataStatus();
    highlightSelectedRows();
    // Còn nhóm ghim mà chưa xếp lịch → xem lịch các nhóm ghim; ngược lại xếp lịch lại.
    if (!validSchedules.length && webSelectedGroups.length) {
      renderManualPreview();
    } else {
      markFilterDirty();
      scheduleAutoSolve(0);
    }
  };

  function renderDataReportBanner(report) {
    const banner = $("dataReportBanner");
    const summary = $("dataReportSummary");
    const list = $("dataReportList");
    if (!banner || !summary || !list) return;
    list.replaceChildren();
    const excluded = report?.excluded || [];
    const failedPages = report?.failedPages || [];
    const partial = Boolean(report?.partial || failedPages.length > 0);
    if (!excluded.length && !partial) {
      banner.hidden = true;
      return;
    }
    const parts = [];
    if (excluded.length) parts.push(`Bỏ qua ${excluded.length} lớp lỗi/thiếu ngày TKB`);
    if (failedPages.length) parts.push(`Lỗi tải ${failedPages.length} trang (${failedPages.join(", ")})`);
    else if (partial) parts.push("Dữ liệu chưa tải đủ trang");
    summary.textContent = `Cảnh báo dữ liệu: ${parts.join(" · ")} (bấm để xem chi tiết)`;
    for (const item of excluded) {
      const li = document.createElement("li");
      const groupCode = `${item.courseId} - Nhóm ${item.groupId}${item.subGroupId ? ` (Tổ ${item.subGroupId})` : ""}`;
      li.textContent = `${groupCode}: ${item.reason}`;
      list.appendChild(li);
    }
    if (failedPages.length) {
      const li = document.createElement("li");
      li.textContent = `Các trang tải thất bại: ${failedPages.join(", ")}. Hãy tìm kiếm lại trên trang ĐKMH để tải đủ.`;
      list.appendChild(li);
    }
    banner.hidden = false;
  }

  let failedPagesList = [];

  function loadCoursesIntoState(payload) {
    const sanitized = Core.sanitizeCoursePayload(payload);
    if (!sanitized.valid) return;
    const cleanPayload = sanitized.payload;
    dataFetchedAt = cleanPayload.fetchedAt || cleanPayload.updatedAt || 0;
    partialData = Boolean(cleanPayload.partial);
    failedPagesList = Array.isArray(cleanPayload.failedPages) ? cleanPayload.failedPages.slice() : [];
    updateDataStatus();
    courseCatalog = Core.normalizeCourses(cleanPayload.ds_nhom_to, {
      partial: cleanPayload.partial,
      failedPages: cleanPayload.failedPages
    });
    if (sanitized.droppedRows.length) {
      courseCatalog.report.excluded.push(...sanitized.droppedRows);
    }
    renderDataReportBanner(courseCatalog.report);
    const termStart = courseCatalog.flatMap((c) => c.groups).find((g) => Number.isFinite(g.termStart))?.termStart;
    rawNhomTo = cleanPayload.ds_nhom_to.map((item) => {
      const parsed = parseTkbString(item.tkb, termStart);
      return { ...item, parsedSessions: parsed.sessions, lecturers: parsed.lecturers };
    });

    const mapSub = new Map();
    for (const g of rawNhomTo) {
      if (!mapSub.has(g.ma_mon)) {
        mapSub.set(g.ma_mon, { ma: g.ma_mon, ten: g.ten_mon, tc: g.so_tc, groupCount: 0, availableGroups: 0 });
      }
      const subject = mapSub.get(g.ma_mon);
      subject.groupCount++;
      if (Number(g.sl_cl) > 0) subject.availableGroups++;
    }
    uniqueSubjects = Array.from(mapSub.values()).sort((a, b) => a.ma.localeCompare(b.ma));

    mountHost();
    renderManualPreview();
    renderPriorityChips();
    reorderTableRows();
  }

  function updateDataStatus() {
    const helper = globalThis.PTITOverlayState;
    if (helper?.buildDataStatusBanner) {
      const info = helper.buildDataStatusBanner({
        fetchedAt: dataFetchedAt,
        now: Date.now(),
        partial: partialData,
        failedPages: failedPagesList,
        onlyAvailable: Boolean(constraintsState?.hard?.onlyAvailable)
      });
      $("dataStatus").textContent = info.text;
      return;
    }
    const minutes = dataFetchedAt ? Math.floor((Date.now() - dataFetchedAt) / 60000) : 0;
    $("dataStatus").textContent = (partialData ? "Dữ liệu chưa đủ trang; hãy tìm kiếm lại trên trang PTIT. " : "") +
      (minutes >= 10 ? "Dữ liệu đã cũ (" + minutes + " phút). Hãy tìm kiếm lại để cập nhật." : "");
  }
  setInterval(updateDataStatus, 30000);

  function formatShortDate(timestamp) {
    const date = new Date(timestamp);
    return `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}`;
  }

  // Mỗi môn một màu trên ma trận (tránh đỏ = trùng lịch, vàng = sao). Gán theo mã môn đã sắp xếp
  // nên cùng một bộ môn luôn giữ màu cũ khi chuyển phương án.
  const SUBJECT_COLORS = ["#4dabf7", "#51cf66", "#b197fc", "#ff922b", "#20c997", "#f783ac", "#94d82d", "#748ffc", "#3bc9db", "#e599f7", "#a9a9a9", "#66d9e8"];
  let subjectColors = new Map();

  function buildSubjectColors(groups) {
    const codes = [...new Set((groups || []).map((g) => g.ma_mon))].sort((a, b) => a.localeCompare(b));
    subjectColors = new Map(codes.map((c, i) => [c, SUBJECT_COLORS[i % SUBJECT_COLORS.length]]));
  }

  function buildMatrixBand(groups, weeksSlice, startWeekNumber) {
    const cellMap = new Map();
    for (let wIdx = 0; wIdx < weeksSlice.length; wIdx++) {
      const week = weeksSlice[wIdx];
      if (!week) continue;
      for (const grp of groups) {
        const sessions = (grp.parsedSessions || grp.sessions || [])
          .filter((s) => sessionOccursInWeek(s, week.startDate));
        const groupKey = `${grp.ma_mon}|${grp.nhom_to}|${grp.to || ""}`;
        const lecText = Array.isArray(grp.lecturers) ? (grp.lecturers.join(", ") || "Chưa rõ") : (grp.lecturers || "Chưa rõ");
        for (const s of sessions) {
          for (let p = s.startPeriod; p <= s.endPeriod; p++) {
            const hour = periodToHour(p);
            if (hour === null) continue;
            const key = `${wIdx}|${s.thu}|${hour}`;
            if (!cellMap.has(key)) cellMap.set(key, []);
            const list = cellMap.get(key);
            if (!list.some((e) => e.groupKey === groupKey)) {
              list.push({
                groupKey,
                color: subjectColors.get(grp.ma_mon),
                title: `${grp.ten_mon || grp.ma_mon} (${grp.ma_mon} · N${grp.nhom_to}${grp.to ? "-T" + grp.to : ""}) · Tiết ${p} (${hour}h) · ${grp.phong || grp.co_so || ""} · GV: ${lecText}`
              });
            }
          }
        }
      }
    }

    let conflictCells = 0;
    const table = document.createElement("table");
    table.className = "matrix";

    const thead = document.createElement("thead");

    const weekRow = document.createElement("tr");
    weekRow.className = "week-label-row";
    const corner1 = document.createElement("th");
    corner1.className = "hour-head";
    corner1.textContent = "Tuần";
    weekRow.appendChild(corner1);
    for (let wIdx = 0; wIdx < WEEKS_PER_BAND; wIdx++) {
      const week = weeksSlice[wIdx];
      const th = document.createElement("th");
      th.colSpan = 7;
      th.className = "week-sep";
      th.textContent = week
        ? `T${startWeekNumber + wIdx} (${formatShortDate(week.startDate)})`
        : `T${startWeekNumber + wIdx}`;
      if (week) th.title = `Tuần ${startWeekNumber + wIdx}: ${formatShortDate(week.startDate)} – ${formatShortDate(week.endDate)}`;
      weekRow.appendChild(th);
    }
    thead.appendChild(weekRow);

    const dayRow = document.createElement("tr");
    dayRow.className = "day-header-row";
    const corner2 = document.createElement("th");
    corner2.className = "hour-head";
    corner2.textContent = "Giờ";
    dayRow.appendChild(corner2);
    for (let wIdx = 0; wIdx < WEEKS_PER_BAND; wIdx++) {
      for (let d = 2; d <= 8; d++) {
        const th = document.createElement("th");
        th.textContent = String(d);
        if (d === 8) th.className = "week-sep";
        dayRow.appendChild(th);
      }
    }
    thead.appendChild(dayRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const hour of MATRIX_HOURS) {
      const tr = document.createElement("tr");
      if (hour === 12) tr.className = "lunch-row";

      const hTd = document.createElement("td");
      hTd.className = "hour-cell";
      hTd.textContent = String(hour);
      tr.appendChild(hTd);

      for (let wIdx = 0; wIdx < WEEKS_PER_BAND; wIdx++) {
        for (let d = 2; d <= 8; d++) {
          const td = document.createElement("td");
          if (d === 8) td.classList.add("week-sep");
          const entries = cellMap.get(`${wIdx}|${d}|${hour}`);
          if (entries?.length === 1) {
            td.classList.add("slot-ok");
            if (entries[0].color) td.style.setProperty("--subj", entries[0].color);
            td.textContent = "v";
            td.title = entries[0].title;
          } else if (entries?.length > 1) {
            conflictCells++;
            td.classList.add("slot-conflict");
            td.textContent = "x";
            td.title = "TRÙNG LỊCH:\n" + entries.map((e) => "• " + e.title).join("\n");
          }
          tr.appendChild(td);
        }
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    return { table, conflictCells };
  }

  function renderMatrix(groups) {
    shownPlanGroups = groups || [];
    updateStarPlanBtn();
    highlightSelectedRows();
    buildSubjectColors(groups);
    const container = $("matrixContainer");
    container.replaceChildren();
    currentWeeks = getScheduleWeeks(rawNhomTo.length ? rawNhomTo : groups);

    const totalWeeks = WEEKS_PER_BAND * 2;
    let totalConflictCells = 0;
    for (let start = 0; start < totalWeeks; start += WEEKS_PER_BAND) {
      const slice = [];
      for (let i = 0; i < WEEKS_PER_BAND; i++) {
        slice.push(currentWeeks[start + i] || null);
      }
      const { table, conflictCells } = buildMatrixBand(groups, slice, start + 1);
      totalConflictCells += conflictCells;
      container.appendChild(table);
    }
    return totalConflictCells;
  }

  function subjectNameOf(code) {
    return rawNhomTo.find((g) => g.ma_mon === code)?.ten_mon || courseCatalog.find((c) => c.courseId === code)?.name || code;
  }

  // Sau khi bỏ / lấy lại môn: đang xem phương án do máy xếp thì xếp lại ngay, còn không thì vẽ lại các nhóm đã bấm.
  function refreshAfterSubjectChange() {
    hideDiagnosisCard();
    markFilterDirty();
    renderLecturerGroups();
    // Đã từng bấm Lọc thì đổi môn sẽ tự xếp lại (kể cả sau khi bấm "Bỏ hết" rồi chọn lại).
    if ((validSchedules.length || hasSolvedOnce) && getAllTaggedSubjectCodes().length) scheduleAutoSolve(0);
    else renderManualPreview();
  }

  // Chọn / bỏ chọn môn để xếp lịch (mục ① và nút × trên thẻ môn). Bỏ chọn cũng bỏ ghim nhóm của môn đó.
  function setSubjectsSelected(codes, selected) {
    const changed = codes.filter((c) => droppedSubjectCodes.has(c) === selected);
    if (!changed.length) return;
    saveUndo();
    let unpinned = false;
    for (const code of changed) {
      if (selected) {
        droppedSubjectCodes.delete(code);
        continue;
      }
      droppedSubjectCodes.add(code);
      pinnedSubjectCodes.delete(code);
      if (webSelectedGroups.some((g) => g.ma_mon === code)) {
        webSelectedGroups = webSelectedGroups.filter((g) => g.ma_mon !== code);
        unpinned = true;
      }
    }
    if (unpinned) {
      chrome.storage.local.set({ webSelectedGroups });
      highlightSelectedRows();
    }
    refreshAfterSubjectChange();
  }

  function dropSubjectFromPlan(code) {
    setSubjectsSelected([code], false);
  }

  function restoreDroppedSubject(code) {
    setSubjectsSelected([code], true);
  }

  function renderDetailsList(groups) {
    const details = $("selectedDetails");
    details.replaceChildren();
    const rows = document.createElement("div");
    rows.className = "subj-rows";
    for (const group of groups) {
      const row = document.createElement("div");
      row.className = "summary-item";
      const color = subjectColors.get(group.ma_mon);
      if (color) row.style.setProperty("--subj", color);

      const main = document.createElement("div");
      main.className = "subj-main";
      const name = document.createElement("span");
      name.className = "subj-name";
      name.textContent = group.ten_mon || group.ma_mon;
      name.title = `${group.ma_mon} · ${group.ten_mon || ""}`;
      const sub = document.createElement("span");
      sub.className = "subj-sub";
      const code = document.createElement("span");
      code.textContent = `${group.ma_mon} · Nhóm ${group.nhom_to}${group.to ? ` · Tổ ${group.to}` : ""}`;
      const lecturers = Array.isArray(group.lecturers) ? group.lecturers.join(", ") : (group.lecturers || "");
      const lecturer = document.createElement("span");
      lecturer.className = "gv-tag" + (lecturers ? "" : " unknown");
      lecturer.textContent = lecturers || "GV chưa rõ";
      sub.append(code, lecturer);
      if (group.unscheduled) {
        const badge = document.createElement("span");
        badge.className = "unscheduled-tag";
        badge.textContent = "Chưa có lịch cố định";
        badge.title = "Môn/lớp chưa có lịch học cố định trên ĐKMH (không xung đột giờ với môn khác)";
        sub.appendChild(badge);
      }
      main.append(name, sub);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "subj-remove";
      remove.textContent = "×";
      remove.title = `Bỏ ${group.ma_mon} khỏi lịch (không xếp môn này nữa; bấm lại ở "Đã bỏ khỏi lịch" để lấy lại)`;
      remove.setAttribute("aria-label", `Bỏ môn ${group.ten_mon || group.ma_mon}`);
      remove.addEventListener("click", () => dropSubjectFromPlan(group.ma_mon));

      row.append(main, remove);
      rows.appendChild(row);
    }
    if (groups.length) details.appendChild(rows);

    if (droppedSubjectCodes.size) {
      const bar = document.createElement("div");
      bar.className = "dropped-bar";
      bar.appendChild(document.createTextNode("Đã bỏ khỏi lịch:"));
      for (const code of droppedSubjectCodes) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "dropped-chip";
        chip.textContent = `${subjectNameOf(code)} ↺`;
        chip.title = `Lấy lại ${code} vào lịch`;
        chip.addEventListener("click", () => restoreDroppedSubject(code));
        bar.appendChild(chip);
      }
      details.appendChild(bar);
    }
  }

  function formatAnalysisDetail(key, part) {
    const v = Number(part.value || 0);
    const valStr = Number.isInteger(v) ? String(v) : v.toFixed(1);
    if (key === "daysOnCampus") return `${valStr} ngày/tuần`;
    if (key === "halfDays") return `${valStr} buổi/tuần`;
    if (key === "gaps") return `${valStr} tiết trống/tuần`;
    if (key === "weekend") return `${valStr} ngày T7–CN/tuần`;
    if (key === "avoidPeriods") return `${valStr} tiết tránh/tuần`;
    if (key === "daysOff") return `${valStr} ngày dính/tuần`;
    return valStr;
  }

  function renderAnalysis(plan, scheduleItem) {
    const list = $("analysisList");
    const meta = $("analysisMeta");
    if (!list || !meta) return;
    list.replaceChildren();

    if (!plan || !plan.length) {
      meta.textContent = "";
      const empty = document.createElement("span");
      empty.className = "analysis-empty";
      empty.textContent = "Bấm nút Lọc hoặc chọn nhóm trên bảng để xem phân tích điểm.";
      list.appendChild(empty);
      return;
    }

    const totalCredits = plan.reduce((sum, g) => sum + (Number(g.so_tc) || 0), 0);
    let scoreTotal = scheduleItem?.localScore;
    let parts = scheduleItem?.parts;
    if (!parts || typeof scoreTotal !== "number") {
      const scored = Core.calculateScheduleScore(plan, constraintsState, {
        scoringWeeks: Core.computeScoringWeeks(courseCatalog.length ? courseCatalog : plan)
      });
      scoreTotal = scored.total;
      parts = scored.parts;
    }

    const tcPart = totalCredits > 0 ? ` · ${totalCredits} TC` : "";
    meta.textContent = `Điểm ${scoreTotal.toFixed(1)}/100${tcPart}`;

    const active = activeSoftOrder();
    const shownKeys = softPriorityOrder.filter((k) => k !== "preferredLecturer");
    if (!shownKeys.length) {
      const empty = document.createElement("span");
      empty.className = "analysis-empty";
      empty.textContent = "Chưa bật tiêu chí Lọc mềm (mặc định 100.0/100).";
      list.appendChild(empty);
      return;
    }

    shownKeys.forEach((key) => {
      const part = parts?.[key];
      if (!part) return;
      const rankIdx = active.indexOf(key);
      const row = document.createElement("div");
      row.className = "analysis-row" + (rankIdx < 0 ? " off" : "");

      const left = document.createElement("span");
      left.className = "analysis-name";
      left.textContent = rankIdx >= 0 ? `#${rankIdx + 1} ${weightLabels[key] || key}` : `${weightLabels[key] || key}`;
      const detail = document.createElement("span");
      detail.className = "analysis-meta";
      detail.textContent = rankIdx >= 0 ? `(${formatAnalysisDetail(key, part)})` : "(chưa tính điểm)";
      left.appendChild(detail);

      const pen = Number(part.penalty || 0);
      const right = document.createElement("span");
      right.className = "analysis-penalty " + (pen < 0.05 ? "zero" : "neg");
      right.textContent = rankIdx < 0 ? "—" : pen < 0.05 ? "0.0đ" : `−${pen.toFixed(1)}đ`;

      row.append(left, right);
      list.appendChild(row);
    });
  }

  function resolvePinnedGroupsFromCatalog() {
    const resolved = [];
    for (const item of webSelectedGroups) {
      const course = courseCatalog.find((c) => c.courseId === item.ma_mon);
      const fromCatalog = course?.groups.find((g) => g.id === item.key || g.sourceIds?.includes(item.key));
      if (fromCatalog) {
        resolved.push({ ...fromCatalog, lecturers: fromCatalog.lecturers.join(", ") || "Chưa rõ" });
        continue;
      }
      const raw = rawNhomTo.find((g) => g.ma_mon === item.ma_mon && g.nhom_to === item.nhom_to && (g.to || "") === (item.to || ""));
      if (raw) resolved.push(raw);
    }
    return resolved;
  }

  function readTableSubjects() {
    const table = findCourseTable();
    const cols = resolveTableColumns(table, true);
    if (!table || !cols) return null;
    const codes = new Set();
    let rows = 0;
    for (const tbody of table.tBodies) {
      for (const tr of tbody.rows) {
        const ma = tr.cells[cols.ma]?.textContent.trim();
        if (!ma || !tr.cells[cols.nhom]?.textContent.trim()) continue;
        codes.add(ma);
        rows++;
      }
    }
    // Tổng số dòng ở chân bảng, dạng "1 - 29 / 29".
    let total = null;
    for (let el = table.parentElement, i = 0; el && i < 8 && total === null; el = el.parentElement, i++) {
      const m = el.innerText?.match(/(?:^|\s)\d+\s*-\s*\d+\s*\/\s*(\d+)(?:\s|$)/);
      if (m) total = Number(m[1]);
    }
    const filterInput = [...document.querySelectorAll("input")].find((el) =>
      !host.contains(el) && /điều kiện lọc/i.test(el.placeholder || ""));
    return { codes, rows, total, filter: filterInput?.value || "" };
  }

  function updateTableSubjects() {
    const info = readTableSubjects();
    if (!info || !info.rows) return;
    const partial = info.total !== null && info.rows < info.total;
    let codes = info.codes;
    // Bảng phân trang: gộp dần các môn đã thấy của cùng một điều kiện lọc.
    if (partial && tableSubjects.codes && tableSubjects.filter === info.filter) {
      codes = new Set([...tableSubjects.codes, ...codes]);
    }
    const signature = `${info.filter}|${partial}|${[...codes].sort().join(",")}`;
    if (signature === tableSubjects.signature) return;
    tableSubjects = { codes, partial, filter: info.filter, signature };
    droppedSubjectCodes = new Set();
    markFilterDirty();
  }

  function hideDiagnosisCard() {
    const card = $("diagnosisCard");
    if (!card) return;
    card.hidden = true;
    card.replaceChildren();
  }

  function applySuggestionRemovalsToUI(units) {
    saveUndo();
    for (const u of units || []) {
      if (u.type === "unpinGroup") {
        const cid = String(u.value).split("|")[0];
        pinnedSubjectCodes.delete(cid);
        webSelectedGroups = webSelectedGroups.filter((g) => g.key !== u.value && g.ma_mon !== cid);
        chrome.storage.local.set({ webSelectedGroups });
        highlightSelectedRows();
      } else if (u.type === "onlyAvailable") {
        constraintsState.hard.onlyAvailable = false;
      } else if (u.type === "clearCampuses") {
        constraintsState.hard.campuses = [];
      } else if (u.type === "forbiddenDay") {
        constraintsState.hard.forbiddenDays = constraintsState.hard.forbiddenDays.filter((d) => d !== u.value);
      } else if (u.type === "forbiddenPeriod") {
        const key = JSON.stringify(u.value);
        constraintsState.hard.forbiddenPeriods = constraintsState.hard.forbiddenPeriods.filter((fp) => JSON.stringify(fp) !== key);
      } else if (u.type === "excludeLecturer") {
        constraintsState.hard.excludeLecturers = constraintsState.hard.excludeLecturers.filter((l) => l !== u.value);
      } else if (u.type === "excludeLecturerBy") {
        setLec(constraintsState.hard.excludeLecturersBy ||= {}, u.value.courseId, u.value.lecturer, false);
      } else if (u.type === "requireLecturersBy") {
        delete (constraintsState.hard.requireLecturersBy ||= {})[u.value];
      } else if (u.type === "maxPeriodsPerDay") {
        constraintsState.hard.maxPeriodsPerDay = null;
      } else if (u.type === "maxConsecutivePeriods") {
        constraintsState.hard.maxConsecutivePeriods = null;
      } else if (u.type === "maxDaysPerWeek") {
        constraintsState.hard.maxDaysPerWeek = null;
      } else if (u.type === "dropCourse") {
        droppedSubjectCodes.add(u.value);
        pinnedSubjectCodes.delete(u.value);
        webSelectedGroups = webSelectedGroups.filter((g) => g.ma_mon !== u.value);
        chrome.storage.local.set({ webSelectedGroups });
        highlightSelectedRows();
      }
    }
    syncSoftWeightsFromOrder();
    updateDataStatus();
    hideDiagnosisCard();
    markFilterDirty();
    scheduleAutoSolve(0);
  }

  function renderDiagnosisCard(diag) {
    const card = $("diagnosisCard");
    if (!card) return;
    card.replaceChildren();
    const conflicts = diag?.pinnedConflicts || [];
    const suggestions = (diag?.suggestions || []).slice(0, 3);
    if (!conflicts.length && !suggestions.length) {
      card.hidden = true;
      return;
    }
    const title = document.createElement("div");
    title.className = "diagnosis-title";
    title.textContent = "Không có lịch phù hợp — Gợi ý tháo gỡ tối thiểu:";
    card.appendChild(title);

    if (conflicts.length) {
      const ul = document.createElement("ul");
      ul.className = "diagnosis-conflicts";
      for (const msg of conflicts) {
        const li = document.createElement("li");
        li.textContent = msg;
        ul.appendChild(li);
      }
      card.appendChild(ul);
    }

    for (const s of suggestions) {
      const row = document.createElement("div");
      row.className = "diagnosis-row";
      const text = document.createElement("span");
      text.className = "diagnosis-text";
      const label = s.remove.map((u) => u.label).join(" + ");
      const countText = s.count >= 50 ? "≥50 phương án" : `${s.count} phương án`;
      text.textContent = `${label} → có ${countText}`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "secondary";
      btn.textContent = "Áp dụng";
      btn.addEventListener("click", () => applySuggestionRemovalsToUI(s.remove));
      row.append(text, btn);
      card.appendChild(row);
    }
    card.hidden = false;
  }

  async function runFilterSolve() {
    clearTimeout(autoSolveTimer);
    hasSolvedOnce = true;
    const version = ++stateVersion;
    solveController?.abort();
    solveController = new AbortController();
    hideDiagnosisCard();
    updateTableSubjects(); // đọc lại bảng ĐKMH ngay lúc bấm Lọc
    const taggedCodes = getAllTaggedSubjectCodes();
    const activePinnedIds = webSelectedGroups
      .filter((g) => pinnedSubjectCodes.has(g.ma_mon))
      .map((g) => g.key);
    constraintsState.hard.mustInclude = taggedCodes;
    constraintsState.hard.pinnedGroups = activePinnedIds;
    syncSoftWeightsFromOrder();
    renderConstraints();
    if (!taggedCodes.length) {
      validSchedules = [];
      renderMatrix([]);
      $("planInfo").textContent = getCandidateSubjectCodes().length
        ? "Chưa chọn môn nào để xếp lịch — tick môn ở mục ① Môn xếp lịch trong Bộ lọc."
        : "Bảng ĐKMH chưa có môn nào để xếp lịch — chọn ĐIỀU KIỆN LỌC trên trang.";
      $("selectedDetails").replaceChildren();
      renderAnalysis([], null);
      $("filterHint").textContent = "";
      return;
    }

    $("filterHint").textContent = "Đang lọc…";
    const courses = courseCatalog.filter((c) => taggedCodes.includes(c.courseId));
    const solveConstraints = { ...constraintsState, hard: { ...constraintsState.hard, mustInclude: taggedCodes, pinnedGroups: activePinnedIds } };
    const result = await Core.solveAsync(courses, solveConstraints, {
      k: 10, signal: solveController.signal, yieldEvery: 500, timeBudgetMs: 1500, partial: partialData
    });
    if (version !== stateVersion) return;

    validSchedules = result.schedules.map((item) => ({
      ...item,
      plan: item.plan.map((g) => ({ ...g, lecturers: g.lecturers.join(", ") || "Chưa rõ" }))
    }));
    currentPlanIndex = 0;

    if (validSchedules.length) {
      $("filterHint").textContent = result.dataComplete
        ? `Đã tìm thấy ${validSchedules.length} phương án`
        : `Tìm thấy ${validSchedules.length} phương án (dữ liệu thiếu ${result.excludedGroups || 0} lớp)`;
      renderSchedule(0);
      return;
    }

    $("filterHint").textContent = "Không tìm thấy lịch thỏa điều kiện";
    renderMatrix([]);
    if (result.provenOverIncompleteData || partialData || result.incompleteData) {
      const skipped = result.excludedGroups || 0;
      $("planInfo").textContent = skipped > 0
        ? `Chưa tìm được lịch trên dữ liệu hiện có (đã bỏ qua ${skipped} lớp lỗi/thiếu ngày TKB).`
        : "Chưa tìm được lịch; dữ liệu chưa đầy đủ trang.";
    } else {
      $("planInfo").textContent = result.status === "no_solution"
        ? "Không có lịch thỏa các ràng buộc lọc."
        : "Chưa tìm được lịch trong thời gian cho phép.";
    }
    renderDetailsList([]);
    renderAnalysis([], null);

    if (result.status === "no_solution" && typeof Core.diagnoseInfeasibleAsync === "function") {
      const diag = await Core.diagnoseInfeasibleAsync(courses, solveConstraints, {
        signal: solveController.signal,
        timeBudgetMs: 800,
        limit: 3
      });
      if (version === stateVersion) renderDiagnosisCard(diag);
    }
  }

  $("applyFilterBtn").addEventListener("click", () => runFilterSolve());

  function renderSchedule(index) {
    const info = $("planInfo");
    if (!validSchedules.length) {
      const pinnedGroups = resolvePinnedGroupsFromCatalog();
      if (pinnedGroups.length) {
        renderMatrix(pinnedGroups);
        return;
      }
      renderMatrix([]);
      info.textContent = "Không có phương án hợp lệ.";
      return;
    }

    const item = validSchedules[index];
    info.textContent = `Phương án ${index + 1}/${validSchedules.length} · Điểm ${item.localScore.toFixed(1)}/100`;
    renderMatrix(item.plan);
    renderDetailsList(item.plan);
    renderAnalysis(item.plan, item);
  }

  const tableColCache = new WeakMap();

  function resolveTableColumns(table, silent = false) {
    if (!table) return null;
    const ths = table.querySelectorAll("thead th");
    if (!ths.length) return null;
    const cached = tableColCache.get(table);
    if (cached && cached.count === ths.length && cached.first === ths[0].textContent) return cached.cols;
    const headers = [...ths].map((th) => Core.normalizeText(th.textContent));
    const cols = {
      ma: headers.findIndex((t) => /^(ma mh|ma mon|ma mon hoc)$/.test(t)),
      ten: headers.findIndex((t) => /^(ten mh|ten mon|ten mon hoc)$/.test(t)),
      nhom: headers.findIndex((t) => /^(nmh|nhom|nhom mh|nhom mon hoc)$/.test(t)),
      to: headers.findIndex((t) => /^(tth|to|to th|to thuc hanh)$/.test(t)),
      con: headers.findIndex((t) => /^(con lai|sl con|so luong con|con)$/.test(t))
    };
    const valid = cols.ma >= 0 && cols.nhom >= 0 ? cols : null;
    tableColCache.set(table, { count: ths.length, first: ths[0].textContent, cols: valid });
    if (!silent) {
      $("tableStatus").textContent = valid ? "" : "Không nhận diện được cột bảng PTIT; chọn môn trong mục Bộ lọc.";
    }
    return valid;
  }

  function getRowInfo(tr) {
    const tds = tr.querySelectorAll("td");
    const cols = resolveTableColumns(tr.closest("table"));
    if (!cols) return null;
    const minNeeded = Math.max(cols.ma, cols.nhom) + 1;
    if (tds.length < minNeeded) return null;

    const ma_mon = tds[cols.ma]?.innerText.trim();
    const ten_mon = cols.ten >= 0 ? (tds[cols.ten]?.innerText.trim() || "") : "";
    const nhom_to = tds[cols.nhom]?.innerText.trim();
    const rawTo = cols.to >= 0 ? tds[cols.to]?.innerText.trim() : "";
    const to = !rawTo || rawTo === "-" ? "" : rawTo;

    if (!ma_mon || !nhom_to || !/^[A-ZÀ-Ỹ][A-Z0-9_-]{2,}$/i.test(ma_mon)) return null;
    if (rawNhomTo.length && !rawNhomTo.some((group) =>
      group.ma_mon === ma_mon && group.nhom_to === nhom_to && (group.to || "") === to
    )) return null;
    const key = `${ma_mon}|${nhom_to}|${to}`;
    return { key, ma_mon, ten_mon, nhom_to, to };
  }

  // Tô xanh trên bảng ĐKMH: các nhóm đã bấm (ghim) + các lớp của phương án đang hiển thị.
  function highlightSelectedRows() {
    const keySet = new Set([...webSelectedGroups.map((g) => g.key), ...planStarKeys(shownPlanGroups)]);
    const rows = document.querySelectorAll("table tbody tr");
    rows.forEach((tr) => {
      const info = getRowInfo(tr);
      if (info && keySet.has(info.key)) {
        tr.dataset.ptitSelected = "1";
        tr.style.backgroundColor = "#dcfce7";
        tr.style.outline = "2px solid #16a34a";
      } else if (tr.dataset.ptitSelected || info) {
        delete tr.dataset.ptitSelected;
        tr.style.backgroundColor = "";
        tr.style.outline = "";
      }
    });
  }

  // Đẩy các lớp tín chỉ đã gắn sao lên đầu bảng "DANH SÁCH MÔN HỌC MỞ ĐĂNG KÝ" (theo thứ tự ★1, ★2, ...),
  // phần còn lại giữ nguyên thứ tự sắp xếp của trang.
  // Chỉ di chuyển/sửa DOM khi cần, để MutationObserver không lặp vô hạn.
  // Vị trí gốc (theo trang) của từng <tr>. React/Mantine giữ nguyên các <tr> và chỉ thay chữ khi
  // sắp xếp/làm mới, nên vị trí gốc của một <tr> là cố định: ghi lại lần đầu thấy nó, trước khi bị dời.
  // Nhờ vậy khi bỏ sao, dòng được trả về đúng chỗ cũ thay vì nằm lại trên đầu bảng.
  const rowNaturalIndex = new WeakMap();

  function assignNaturalIndexes(rows, isStarred) {
    const known = (tr) => rowNaturalIndex.has(tr) && !isStarred(tr);
    for (let i = 0; i < rows.length; i++) {
      const tr = rows[i];
      if (rowNaturalIndex.has(tr)) continue;
      // Dòng mới do trang thêm vào: đặt giữa hai dòng (không gắn sao) liền trước và liền sau nó.
      let prev = null, next = null;
      for (let j = i - 1; j >= 0 && prev === null; j--) if (known(rows[j])) prev = rowNaturalIndex.get(rows[j]);
      for (let j = i + 1; j < rows.length && next === null; j++) if (known(rows[j])) next = rowNaturalIndex.get(rows[j]);
      const idx = prev === null && next === null ? i
        : prev === null ? next - 1
          : next === null ? prev + 1
            : (prev + next) / 2;
      rowNaturalIndex.set(tr, idx);
    }
  }

  function reorderTableRows(scrollToTop = false) {
    const starRank = new Map(starredKeys.map((k, i) => [k, i]));
    document.querySelectorAll("table").forEach((table) => {
      if (host.contains(table)) return;
      const cols = resolveTableColumns(table, true);
      if (!cols) return;
      for (const tbody of table.tBodies) {
        const rows = [...tbody.rows];
        const rankOf = new Map();
        for (const tr of rows) {
          const cells = tr.cells;
          const ma = cells[cols.ma]?.textContent.trim() || "";
          const nhom = cells[cols.nhom]?.textContent.trim() || "";
          if (!ma || !nhom || cells.length < 2) continue;
          const rawTo = cols.to >= 0 ? (cells[cols.to]?.textContent.trim() || "") : "";
          const to = rawTo === "-" ? "" : rawTo;
          const key = `${ma}|${nhom}|${to}`;
          const starred = starRank.has(key);
          ensureStarButton(tr, key, starred);
          if (starred) rankOf.set(tr, starRank.get(key));
          if ((tr.dataset.ptitStar === "1") !== starred) {
            if (starred) tr.dataset.ptitStar = "1"; else delete tr.dataset.ptitStar;
            tr.style.boxShadow = starred ? "inset 5px 0 0 #f59f00" : "";
          }
        }
        assignNaturalIndexes(rows, (tr) => rankOf.has(tr));
        // Thứ tự mong muốn: lớp gắn sao (★1, ★2, …) rồi các dòng còn lại theo vị trí gốc.
        const desired = rows.slice().sort((a, b) => {
          const ra = rankOf.has(a) ? rankOf.get(a) : Infinity;
          const rb = rankOf.has(b) ? rankOf.get(b) : Infinity;
          if (ra !== rb) return ra - rb;
          return rowNaturalIndex.get(a) - rowNaturalIndex.get(b);
        });
        // Chỉ dời những dòng lệch chỗ, để MutationObserver không lặp vô hạn.
        let cursor = tbody.firstElementChild;
        for (const tr of desired) {
          if (tr === cursor) cursor = cursor.nextElementSibling;
          else tbody.insertBefore(tr, cursor);
        }
      }
      if (scrollToTop) {
        const viewport = table.closest(".mantine-ScrollArea-viewport") || table.parentElement;
        if (viewport) viewport.scrollTop = 0;
      }
    });
  }

  document.addEventListener("click", (e) => {
    if (e.composedPath().includes(host)) return;

    const tr = e.target.closest("table tbody tr");
    if (!tr) return;

    const info = getRowInfo(tr);
    if (!info) return;

    const existsIdx = webSelectedGroups.findIndex((item) => item.key === info.key);
    saveUndo();
    if (existsIdx >= 0) {
      webSelectedGroups.splice(existsIdx, 1);
      pinnedSubjectCodes.delete(info.ma_mon);
    } else {
      webSelectedGroups = webSelectedGroups.filter((item) => item.ma_mon !== info.ma_mon);
      webSelectedGroups.push(info);
      pinnedSubjectCodes.add(info.ma_mon);
    }

    chrome.storage.local.set({ webSelectedGroups });
    highlightSelectedRows();
    renderManualPreview();
  });

  // Lọc "Còn chỗ" (cột Còn lại > 0) trên bảng ĐKMH; xem mountTableTools/applySeatsFilter.
  let seatsOnly = false;
  let seatsHiddenCount = 0;
  let highlightQueued = false;
  const observer = new MutationObserver(() => {
    if (highlightQueued) return;
    highlightQueued = true;
    requestAnimationFrame(() => {
      highlightQueued = false;
      mountHost();
      updateTableSubjects();
      highlightSelectedRows();
      reorderTableRows();
      mountTableTools();
      applySeatsFilter();
    });
  });
  // characterData: React/Mantine tái sử dụng <tr> khi sắp xếp/làm mới, chỉ thay chữ bên trong.
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin || event.data?.type !== "PTIT_COURSES_DATA") return;
    const sanitized = Core.sanitizeCoursePayload(event.data.payload);
    if (!sanitized.valid) {
      console.warn("[PTIT Scheduler] Bỏ qua payload PTIT_COURSES_DATA không hợp lệ.");
      return;
    }
    chrome.storage.local.set({ ptitCourseData: sanitized.payload });
    loadCoursesIntoState(event.data.payload);
  });

  mountHost();
  renderMatrix([]);
  renderConstraints();

  chrome.storage.local.get(["ptitCourseData", "webSelectedGroups", "starredGroups", "seatsOnly", FILTER_STORAGE_KEY], (res) => {
    seatsOnly = res.seatsOnly === true;
    mountTableTools();
    applySeatsFilter();
    restoreFilterSettings(res[FILTER_STORAGE_KEY]);
    filterSettingsLoaded = true;
    updateDataStatus();
    renderConstraints();
    if (Array.isArray(res.webSelectedGroups)) {
      webSelectedGroups = res.webSelectedGroups;
      pinnedSubjectCodes = new Set(webSelectedGroups.map((g) => g.ma_mon));
    }
    if (Array.isArray(res.starredGroups)) {
      starredKeys = onePerSubject([...new Set(res.starredGroups.filter((k) => typeof k === "string" && k.includes("|")))]);
    }
    renderPriorityChips();
    reorderTableRows();
    if (res.ptitCourseData) loadCoursesIntoState(res.ptitCourseData);
  });

  $("onlyAvailable").addEventListener("change", () => {
    saveUndo();
    constraintsState.hard.onlyAvailable = $("onlyAvailable").checked;
    updateDataStatus();
    markFilterDirty();
    scheduleAutoSolve();
  });

  // ---- Nút "Còn chỗ" + "Xóa chọn" gắn cạnh nút "Làm mới" của bảng DANH SÁCH MÔN HỌC MỞ ĐĂNG KÝ ----
  // Hai nút là bản sao (cloneNode) của nút "Làm mới" để trông giống giao diện trang, nhưng không mang
  // sự kiện React nào. Lọc "Còn chỗ" chỉ ẩn dòng (display:none), không đụng tới ô CHỌN hay dữ liệu.

  function findOpenListRefreshBtn() {
    const buttons = [...document.querySelectorAll("button")].filter((b) => !b.closest("#ptit-table-tools") &&
      Core.normalizeText(b.textContent) === "lam moi");
    if (!buttons.length) return null;
    const heading = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")]
      .find((h) => Core.normalizeText(h.textContent) === "danh sach mon hoc mo dang ky");
    if (!heading) return buttons[0];
    return buttons.find((b) => heading.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) || null;
  }

  function makeTableToolButton(template, id, text, title) {
    const btn = template.cloneNode(true);
    // Nút "Làm mới" có thể đang ở trạng thái tải (vòng quay) lúc sao chép: bỏ hết dấu vết đó.
    ["data-loading", "data-disabled", "aria-busy", "aria-disabled", "disabled"].forEach((a) => btn.removeAttribute(a));
    btn.querySelectorAll("[class*='oader'], [class*='pinner'], [role='progressbar']").forEach((el) => el.remove());
    btn.querySelectorAll("[data-loading], [style*='visibility'], [style*='opacity']").forEach((el) => {
      el.removeAttribute("data-loading");
      el.style.visibility = "";
      el.style.opacity = "";
    });
    btn.id = id;
    btn.type = "button";
    btn.title = title;
    btn.querySelectorAll("svg, img").forEach((el) => el.remove());
    // Thay chữ "Làm mới" ở nút con sâu nhất, giữ nguyên cấu trúc span của Mantine.
    const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    const label = texts.find((t) => t.textContent.trim());
    if (label) {
      label.textContent = text;
      texts.filter((t) => t !== label).forEach((t) => { t.textContent = ""; });
    } else {
      btn.textContent = text;
    }
    btn.dataset.ptitLabel = "1";
    return btn;
  }

  // Chỉ ghi khi chữ thật sự đổi: mỗi lần ghi là một mutation, MutationObserver bên dưới sẽ gọi lại
  // applySeatsFilter → updateSeatsBtn, nên ghi vô điều kiện sẽ thành vòng lặp không dứt.
  function setToolButtonText(btn, text) {
    const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (walker.currentNode.textContent.trim()) {
        if (walker.currentNode.textContent !== text) walker.currentNode.textContent = text;
        return;
      }
    }
    if (btn.textContent !== text) btn.textContent = text;
  }

  function setStyleIfChanged(el, prop, value) {
    if (el.style[prop] !== value) el.style[prop] = value;
  }

  function updateSeatsBtn() {
    const btn = document.getElementById("ptitSeatsBtn");
    if (!btn) return;
    const pressed = seatsOnly ? "true" : "false";
    if (btn.getAttribute("aria-pressed") !== pressed) btn.setAttribute("aria-pressed", pressed);
    setStyleIfChanged(btn, "background", seatsOnly ? "rgb(22, 163, 74)" : "");
    setStyleIfChanged(btn, "borderColor", seatsOnly ? "rgb(22, 163, 74)" : "");
    setStyleIfChanged(btn, "color", seatsOnly ? "rgb(255, 255, 255)" : "");
    setToolButtonText(btn, seatsOnly ? `✓ Còn chỗ${seatsHiddenCount ? ` (ẩn ${seatsHiddenCount})` : ""}` : "Còn chỗ");
  }

  function mountTableTools() {
    if (document.getElementById("ptit-table-tools")) return;
    const refresh = findOpenListRefreshBtn();
    if (!refresh) return;
    const box = document.createElement("span");
    box.id = "ptit-table-tools";
    box.style.cssText = "display:inline-flex;align-items:center;gap:6px;margin-left:6px;vertical-align:middle;";
    const seatsBtn = makeTableToolButton(refresh, "ptitSeatsBtn", "Còn chỗ", "Chỉ hiện các lớp còn chỗ (cột Còn lại > 0). Bấm lần nữa để hiện lại tất cả.");
    const clearBtn = makeTableToolButton(refresh, "ptitClearBtn", "Xóa chọn", "Bỏ ghim mọi nhóm đã bấm trên bảng ĐKMH (không đụng tới ô CHỌN)");
    seatsBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      seatsOnly = !seatsOnly;
      chrome.storage.local.set({ seatsOnly });
      applySeatsFilter();
    });
    clearBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearWebSelection();
    });
    box.append(seatsBtn, clearBtn);
    refresh.after(box);
    updateSeatsBtn();
  }

  function applySeatsFilter() {
    const table = findCourseTable();
    const cols = table && resolveTableColumns(table, true);
    let hidden = 0;
    document.querySelectorAll("table tbody tr").forEach((tr) => {
      let hide = false;
      if (seatsOnly && cols && cols.con >= 0 && tr.closest("table") === table) {
        const td = tr.querySelectorAll("td")[cols.con];
        // Chỉ đọc chữ của chính ô, bỏ qua nút ★ (có số thứ tự) mà extension gắn vào bảng.
        const text = td ? [...td.childNodes].filter((n) => !(n.classList?.contains(STAR_CLASS))).map((n) => n.textContent).join("") : "";
        const left = /^\s*-?\d+\s*$/.test(text) ? parseInt(text, 10) : NaN;
        hide = Number.isFinite(left) && left <= 0;
      }
      if (hide) {
        hidden++;
        if (tr.dataset.ptitFull !== "1") { tr.dataset.ptitFull = "1"; tr.style.display = "none"; }
      } else if (tr.dataset.ptitFull) {
        delete tr.dataset.ptitFull;
        tr.style.display = "";
      }
    });
    seatsHiddenCount = hidden;
    updateSeatsBtn();
  }

  function clearWebSelection() {
    saveUndo();
    webSelectedGroups = [];
    pinnedSubjectCodes.clear();
    chrome.storage.local.set({ webSelectedGroups: [] });
    highlightSelectedRows();
    renderManualPreview();
  }

  $("pickAllSubjects").addEventListener("click", () => setSubjectsSelected(getCandidateSubjectCodes(), true));
  $("pickNoSubjects").addEventListener("click", () => setSubjectsSelected(getCandidateSubjectCodes(), false));

  $("prevPlan").addEventListener("click", () => {
    if (currentPlanIndex > 0) renderSchedule(--currentPlanIndex);
  });

  $("nextPlan").addEventListener("click", () => {
    if (currentPlanIndex < validSchedules.length - 1) renderSchedule(++currentPlanIndex);
  });
})();
