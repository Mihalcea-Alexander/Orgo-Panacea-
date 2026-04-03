
(() => {
  'use strict';

  const DATA = window.PANACEA_DATA;
  const STORAGE_KEY = 'orgo_panacea_pwa_v2_progress';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const TOPIC_ORDER = DATA.topicOrder.slice();
  const ALL_PROBLEMS = [...DATA.reactionProblems, ...DATA.namingProblems];
  const MOLECULES = DATA.molecules;

  const state = {
    currentProblemId: null,
    filteredProblemIds: [],
    currentStepIndex: 0,
    boardSolvedForStep: false,
    stepStartedAt: Date.now(),
    loadedAt: Date.now(),
    startChoiceSelection: null,
    reagentSelections: {},
    revealActive: false,
    currentTab: 'practice',
    smartMode: false,
    smartPrefs: { namingAfterCore: true },
    filters: {
      kind: new Set(['reaction','naming']),
      difficulty: new Set(['easy','medium','hard']),
      mode: new Set(['predict-product','missing-reagent','missing-start']),
      stepBand: new Set(['single','multi']),
      unsolvedOnly: true,
      starredOnly: false,
      selectedTopic: null,
      selectedSubtopic: null,
    },
    progress: loadProgress(),
  };

  const els = {};
  let board = null;
  let sketcher = null;
  let atomEditContext = null;

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return {
          perProblem: {},
          starred: {},
          notes: {},
          recent: [],
          smart: { enabled: false, topicIndex: 0, difficultyStage: 'easy' }
        };
      }
      const parsed = JSON.parse(raw);
      return {
        perProblem: parsed.perProblem || {},
        starred: parsed.starred || {},
        notes: parsed.notes || {},
        recent: parsed.recent || [],
        smart: parsed.smart || { enabled: false, topicIndex: 0, difficultyStage: 'easy' }
      };
    } catch (err) {
      console.warn('Progress load failed', err);
      return {
        perProblem: {},
        starred: {},
        notes: {},
        recent: [],
        smart: { enabled: false, topicIndex: 0, difficultyStage: 'easy' }
      };
    }
  }

  function saveProgress() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress));
  }

  function recordRecent(entry) {
    state.progress.recent.unshift({ ...entry, timestamp: Date.now() });
    state.progress.recent = state.progress.recent.slice(0, 40);
    saveProgress();
  }

  function problemById(id) {
    return ALL_PROBLEMS.find(p => p.id === id);
  }

  function getMol(mid) {
    return MOLECULES[mid];
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function createSvgEl(name, attrs = {}) {
    const el = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) el.setAttribute(k, String(v));
    }
    return el;
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function uid(prefix = 'id') {
    uid._v = (uid._v || 0) + 1;
    return `${prefix}_${uid._v}`;
  }

  function arrayUnique(arr) {
    return [...new Set(arr)];
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function titleCase(s) {
    return s.replace(/\b\w/g, m => m.toUpperCase());
  }

  function atomLabelFromState(atom) {
    const el = atom.el || 'C';
    const hCount = atom.h || 0;
    const charge = atom.charge || 0;
    const stereo = atom.stereo || null;
    let base = el;
    if (el === 'C' && charge === 0 && !atom.showLabel) base = '';
    if (el !== 'C') {
      if (hCount > 0) base += 'H' + (hCount > 1 ? hCount : '');
    }
    if (charge > 0) base += '+' + (charge > 1 ? charge : '');
    if (charge < 0) base += '−' + (charge < -1 ? Math.abs(charge) : '');
    if (stereo) base += ` (${stereo})`;
    return base;
  }

  function expectedBondStereo(bond) {
    if (bond.stereo === 'STEREOE') return 'E';
    if (bond.stereo === 'STEREOZ') return 'Z';
    return null;
  }

  function normalizeName(str) {
    return (str || '')
      .toLowerCase()
      .replace(/[–—]/g, '-')
      .replace(/[()\[\]\s,]/g, '')
      .replace(/α/g, 'alpha')
      .replace(/β/g, 'beta')
      .replace(/γ/g, 'gamma')
      .replace(/δ/g, 'delta')
      .replace(/ethanoylchloride/g, 'ethanoylchloride')
      .replace(/acetylchloride/g, 'ethanoylchloride')
      .replace(/propionyl/g, 'propanoyl')
      .replace(/toluene/g, 'methylbenzene')
      .replace(/anisole/g, 'methoxybenzene')
      .replace(/aniline/g, 'benzenamine')
      .replace(/hydroxybenzene/g, 'phenol')
      .replace(/pxylene/g, '1,4dimethylbenzene')
      .replace(/mxylene/g, '1,3dimethylbenzene')
      .replace(/oxylene/g, '1,2dimethylbenzene')
      .replace(/p-/g, '4-')
      .replace(/m-/g, '3-')
      .replace(/o-/g, '2-')
      .replace(/n,n-/g, 'nn')
      .replace(/n-/g, 'n')
      .replace(/-/g, '');
  }

  function damerauLevenshtein(a, b) {
    const da = {};
    const maxDist = a.length + b.length;
    const d = Array.from({ length: a.length + 2 }, () => Array(b.length + 2).fill(0));
    d[0][0] = maxDist;
    for (let i = 0; i <= a.length; i++) {
      d[i + 1][0] = maxDist;
      d[i + 1][1] = i;
    }
    for (let j = 0; j <= b.length; j++) {
      d[0][j + 1] = maxDist;
      d[1][j + 1] = j;
    }
    for (let i = 1; i <= a.length; i++) {
      let db = 0;
      for (let j = 1; j <= b.length; j++) {
        const i1 = da[b[j - 1]] || 0;
        const j1 = db;
        let cost = 1;
        if (a[i - 1] === b[j - 1]) {
          cost = 0;
          db = j;
        }
        d[i + 1][j + 1] = Math.min(
          d[i][j] + cost,
          d[i + 1][j] + 1,
          d[i][j + 1] + 1,
          d[i1][j1] + (i - i1 - 1) + 1 + (j - j1 - 1)
        );
      }
      da[a[i - 1]] = i;
    }
    return d[a.length + 1][b.length + 1];
  }

  function gradeNameAnswer(answer, acceptedList) {
    const raw = (answer || '').trim();
    if (!raw) return { ok: false, message: 'Enter a name before checking.' };
    const normalized = normalizeName(raw);
    const normalizedAccepted = acceptedList.map(name => normalizeName(name));
    if (normalizedAccepted.includes(normalized)) {
      return { ok: true, message: 'Correct.' };
    }
    const stereoFreeInput = normalized.replace(/^\((r|s|e|z)\)/, '');
    for (const accepted of normalizedAccepted) {
      const stereoFreeAccepted = accepted.replace(/^\((r|s|e|z)\)/, '');
      if (stereoFreeInput === stereoFreeAccepted) {
        return { ok: false, message: 'Close, but the stereodescriptor is missing or incorrect.' };
      }
    }
    let best = { score: -Infinity, label: acceptedList[0] };
    for (const accepted of normalizedAccepted) {
      const dist = damerauLevenshtein(normalized, accepted);
      const maxLen = Math.max(normalized.length, accepted.length, 1);
      const score = 1 - dist / maxLen;
      if (score > best.score) best = { score, label: accepted };
    }
    if (best.score >= 0.93) {
      return { ok: true, message: 'Accepted. The answer is close enough to the expected IUPAC form.' };
    }
    if (best.score >= 0.85) {
      return { ok: false, message: 'Very close, but still off enough to miss. Check locants, stereochemistry, or N-substituent placement.' };
    }
    return { ok: false, message: 'Not correct.' };
  }

  function getProblemProgress(id) {
    if (!state.progress.perProblem[id]) {
      state.progress.perProblem[id] = {
        attempts: 0,
        solvedCount: 0,
        firstPassSolves: 0,
        incorrectChecks: 0,
        hints: 0,
        reveals: 0,
        timeMs: 0,
        lastSolvedAt: null
      };
    }
    return state.progress.perProblem[id];
  }

  function markHintUsed() {
    const p = getProblemProgress(state.currentProblemId);
    p.hints += 1;
    saveProgress();
  }

  function markRevealUsed() {
    const p = getProblemProgress(state.currentProblemId);
    p.reveals += 1;
    saveProgress();
  }

  function markProblemSolved(problemId, wasFirstPass) {
    const p = getProblemProgress(problemId);
    p.solvedCount += 1;
    if (wasFirstPass) p.firstPassSolves += 1;
    p.lastSolvedAt = Date.now();
    p.timeMs += Date.now() - state.loadedAt;
    saveProgress();
  }

  function markAttempt(problemId, correct) {
    const p = getProblemProgress(problemId);
    p.attempts += 1;
    if (!correct) p.incorrectChecks += 1;
    saveProgress();
  }

  function isSolved(problemId) {
    return !!(state.progress.perProblem[problemId] && state.progress.perProblem[problemId].solvedCount > 0);
  }

  function toggleStar(problemId) {
    if (state.progress.starred[problemId]) delete state.progress.starred[problemId];
    else state.progress.starred[problemId] = true;
    saveProgress();
  }

  function getTopicProblems(topic) {
    return ALL_PROBLEMS.filter(p => p.topic === topic);
  }

  function getProblemsForTopicAndDifficulty(topic, difficulty) {
    return ALL_PROBLEMS.filter(p => p.topic === topic && p.difficulty === difficulty);
  }

  function computeTopicCompetence(topic) {
    const probs = getTopicProblems(topic);
    if (!probs.length) return { score: 0, solved: 0, total: 0, firstPass: 0, accuracy: 0, hintRate: 0, revealRate: 0 };
    let solved = 0, attempts = 0, incorrect = 0, hints = 0, reveals = 0, firstPass = 0;
    probs.forEach(p => {
      const prog = state.progress.perProblem[p.id];
      if (!prog) return;
      solved += prog.solvedCount > 0 ? 1 : 0;
      attempts += prog.attempts;
      incorrect += prog.incorrectChecks;
      hints += prog.hints;
      reveals += prog.reveals;
      firstPass += prog.firstPassSolves > 0 ? 1 : 0;
    });
    const accuracy = attempts ? 1 - incorrect / attempts : 0;
    const hintRate = solved ? hints / solved : 0;
    const revealRate = solved ? reveals / solved : 0;
    const masteryCoverage = solved / probs.length;
    const score = clamp((0.45 * accuracy + 0.35 * masteryCoverage + 0.20 * (1 - Math.min(1, revealRate * 0.5))), 0, 1);
    return { score, solved, total: probs.length, firstPass, accuracy, hintRate, revealRate };
  }

  function weakSubtopics(limit = 6) {
    const map = new Map();
    ALL_PROBLEMS.forEach(p => {
      const key = `${p.topic}::${p.subtopic}`;
      if (!map.has(key)) map.set(key, { topic: p.topic, subtopic: p.subtopic, total: 0, solved: 0, attempts: 0, incorrect: 0, reveals: 0 });
      const bucket = map.get(key);
      bucket.total += 1;
      const prog = state.progress.perProblem[p.id];
      if (prog) {
        bucket.solved += prog.solvedCount > 0 ? 1 : 0;
        bucket.attempts += prog.attempts;
        bucket.incorrect += prog.incorrectChecks;
        bucket.reveals += prog.reveals;
      }
    });
    return [...map.values()]
      .map(item => {
        const accuracy = item.attempts ? 1 - item.incorrect / item.attempts : 0;
        const coverage = item.total ? item.solved / item.total : 0;
        item.score = 0.5 * accuracy + 0.5 * coverage - Math.min(0.3, item.reveals * 0.04);
        return item;
      })
      .sort((a, b) => a.score - b.score)
      .slice(0, limit);
  }

  function problemTopicKey(problem) {
    return problem.topic;
  }

  function isProblemVisible(problem) {
    const f = state.filters;
    if (!f.kind.has(problem.kind)) return false;
    if (!f.difficulty.has(problem.difficulty)) return false;
    if (problem.kind === 'reaction') {
      if (!f.mode.has(problem.mode)) return false;
      const band = problem.multiStep ? 'multi' : 'single';
      if (!f.stepBand.has(band)) return false;
    }
    if (f.unsolvedOnly && isSolved(problem.id)) return false;
    if (f.starredOnly && !state.progress.starred[problem.id]) return false;
    if (f.selectedTopic && problem.topic !== f.selectedTopic) return false;
    if (f.selectedSubtopic && problem.subtopic !== f.selectedSubtopic) return false;
    return true;
  }

  function applyFilters() {
    state.filteredProblemIds = ALL_PROBLEMS.filter(isProblemVisible).map(p => p.id);
    if (!state.filteredProblemIds.includes(state.currentProblemId)) {
      state.currentProblemId = state.filteredProblemIds[0] || ALL_PROBLEMS[0]?.id || null;
      resetProblemState();
    }
    renderQuickStats();
    renderLibraries();
    renderCurrentProblem();
    renderDashboard();
  }

  function resetProblemState() {
    state.currentStepIndex = 0;
    state.boardSolvedForStep = false;
    state.startChoiceSelection = null;
    state.reagentSelections = {};
    state.revealActive = false;
    state.loadedAt = Date.now();
    if (board) board.reset();
    if (sketcher) sketcher.resetGraph();
  }

  function selectProblem(problemId) {
    state.currentProblemId = problemId;
    resetProblemState();
    renderLibraries();
    renderCurrentProblem();
    renderDashboard();
  }

  function currentProblem() {
    return problemById(state.currentProblemId);
  }

  function currentStep() {
    const prob = currentProblem();
    if (!prob || prob.kind !== 'reaction') return null;
    return prob.steps[state.currentStepIndex];
  }

  function formatProblemMeta(problem) {
    if (!problem) return '';
    const chips = [
      `<span class="badge soft">${problem.kind === 'reaction' ? 'Reaction' : 'Naming'}</span>`,
      `<span class="badge soft">${titleCase(problem.difficulty)}</span>`,
      `<span class="badge soft">${problem.topic}</span>`,
      `<span class="badge soft">${problem.subtopic}</span>`
    ];
    if (problem.kind === 'reaction') {
      chips.push(`<span class="badge soft">${problem.multiStep ? `${problem.stepCount} steps` : '1 step'}</span>`);
      chips.push(`<span class="badge soft">${problem.mode.replace(/-/g,' ')}</span>`);
    } else {
      chips.push(`<span class="badge soft">${problem.direction === 'structure-to-name' ? 'Structure → name' : 'Name → structure'}</span>`);
    }
    return chips.join(' ');
  }

  function mountMiniMolecule(container, molId, width = 180, height = 120) {
    const svg = createSvgEl('svg', { viewBox: `0 0 ${width} ${height}`, class: 'miniMolSvg' });
    clearNode(container);
    container.appendChild(svg);
    drawStaticScene(svg, [{ type: 'molecule', molId, position: { x: width / 2, y: height / 2 }, scale: 1 }], { width, height, fitPadding: 20 });
    return svg;
  }

  function renderReagentDescriptor(desc) {
    const wrapper = document.createElement('div');
    wrapper.className = desc.kind === 'molecule' ? 'reagentCard' : 'reagentChip';
    if (desc.kind === 'molecule' && desc.display === 'structure') {
      mountMiniMolecule(wrapper, desc.molId, 160, 110);
      const label = document.createElement('div');
      label.className = 'smallText';
      label.textContent = desc.label || getMol(desc.molId).label || '';
      wrapper.appendChild(label);
    } else if (desc.kind === 'molecule') {
      wrapper.textContent = desc.label || getMol(desc.molId).label || '';
    } else {
      wrapper.textContent = desc.text;
    }
    return wrapper;
  }

  function renderOverview(problem) {
    els.problemTitle.textContent = problem.title;
    els.problemMeta.innerHTML = formatProblemMeta(problem);
    els.promptText.textContent = problem.prompt;
    clearNode(els.overviewStart);
    clearNode(els.overviewReagents);
    clearNode(els.overviewTarget);

    if (problem.kind === 'reaction') {
      const firstStep = problem.steps[0];
      const startWrap = document.createElement('div');
      startWrap.className = 'molCard';
      mountMiniMolecule(startWrap, firstStep.startMolId);
      els.overviewStart.appendChild(startWrap);

      if (problem.mode === 'missing-start') {
        els.overviewStart.appendChild(makeBadge('Start hidden until selected.', 'warn'));
      }

      const stepReagents = problem.mode === 'missing-reagent' ? (currentStep() ? currentStep().reagentChoices[0] || [] : []) : problem.overview.stepReagents.flat();
      const reagentHost = document.createElement('div');
      reagentHost.className = 'reagentStack';
      (stepReagents || []).forEach(r => reagentHost.appendChild(renderReagentDescriptor(r)));
      els.overviewReagents.appendChild(reagentHost);

      const targetWrap = document.createElement('div');
      targetWrap.className = 'molCard';
      mountMiniMolecule(targetWrap, problem.overview.finalProductMolId);
      els.overviewTarget.appendChild(targetWrap);
    } else {
      if (problem.direction === 'structure-to-name') {
        const molCard = document.createElement('div');
        molCard.className = 'molCard';
        mountMiniMolecule(molCard, problem.molId);
        els.overviewStart.appendChild(molCard);
        els.overviewTarget.appendChild(makeBadge('Name input graded with fuzzy tolerance.', 'soft'));
      } else {
        els.overviewStart.appendChild(makeBadge(problem.displayName, 'soft'));
        els.overviewTarget.appendChild(makeBadge('Sketch the requested structure.', 'soft'));
      }
      els.overviewReagents.appendChild(makeBadge(problem.subtopic, 'soft'));
    }
  }

  function makeBadge(text, variant = 'soft') {
    const span = document.createElement('span');
    span.className = `badge ${variant}`;
    span.textContent = text;
    return span;
  }

  function renderQuickStats() {
    clearNode(els.quickStats);
    const solved = ALL_PROBLEMS.filter(p => isSolved(p.id)).length;
    const total = ALL_PROBLEMS.length;
    const filtered = state.filteredProblemIds.length;
    const recentAccuracy = (() => {
      const recent = state.progress.recent.slice(0, 20);
      if (!recent.length) return 0;
      return Math.round(100 * recent.filter(r => r.correct).length / recent.length);
    })();
    const smart = state.progress.smart;
    const topic = TOPIC_ORDER[smart.topicIndex] || TOPIC_ORDER[0];
    [
      `Solved ${solved}/${total}`,
      `Queue ${filtered}`,
      `Recent accuracy ${recentAccuracy}%`,
      `Smart track: ${smart.enabled ? `${topic} · ${titleCase(smart.difficultyStage)}` : 'off'}`
    ].forEach(text => {
      const pill = document.createElement('div');
      pill.className = 'statPill';
      pill.textContent = text;
      els.quickStats.appendChild(pill);
    });
  }

  function groupBy(items, getter) {
    const map = new Map();
    items.forEach(item => {
      const key = getter(item);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    });
    return map;
  }

  function renderLibraries() {
    renderLibrarySection(els.reactionLibrary, ALL_PROBLEMS.filter(p => p.kind === 'reaction'));
    renderLibrarySection(els.namingLibrary, ALL_PROBLEMS.filter(p => p.kind === 'naming'));
  }

  function renderLibrarySection(container, problems) {
    clearNode(container);
    const byTopic = groupBy(problems, p => p.topic);
    [...byTopic.entries()].sort((a,b) => TOPIC_ORDER.indexOf(a[0]) - TOPIC_ORDER.indexOf(b[0])).forEach(([topic, topicProblems]) => {
      const details = document.createElement('details');
      details.className = 'libraryTopic';
      if (state.filters.selectedTopic === topic) details.open = true;

      const solvedTopic = topicProblems.filter(p => isSolved(p.id)).length;
      const summary = document.createElement('summary');
      summary.innerHTML = `<span>${topic}</span><span class="countPill">${solvedTopic}/${topicProblems.length}</span>`;
      details.appendChild(summary);

      const body = document.createElement('div');
      body.className = 'panelBody';
      const bySub = groupBy(topicProblems, p => p.subtopic);
      [...bySub.entries()].sort((a,b)=>a[0].localeCompare(b[0])).forEach(([subtopic, subProblems]) => {
        const subDet = document.createElement('details');
        subDet.className = 'librarySubtopic';
        if (state.filters.selectedSubtopic === subtopic) subDet.open = true;
        const solvedSub = subProblems.filter(p => isSolved(p.id)).length;
        const subSummary = document.createElement('summary');
        subSummary.innerHTML = `<span>${subtopic}</span><span class="countPill">${solvedSub}/${subProblems.length}</span>`;
        subDet.appendChild(subSummary);
        const subBody = document.createElement('div');
        subBody.className = 'panelBody';
        subProblems.slice().sort((a,b)=>a.title.localeCompare(b.title)).forEach(prob => {
          const item = document.createElement('div');
          item.className = 'libraryItem' + (prob.id === state.currentProblemId ? ' active' : '');
          item.innerHTML = `
            <div class="row">
              <div><strong>${prob.title}</strong></div>
              <div class="countPill">${titleCase(prob.difficulty)}</div>
            </div>
            <div class="row">
              <div class="smallText">${prob.kind === 'reaction' ? `${prob.multiStep ? prob.stepCount + ' steps' : 'single step'} · ${prob.mode.replace(/-/g,' ')}` : prob.direction.replace(/-/g,' ')}</div>
              <div>${isSolved(prob.id) ? '<span class="badge good">Solved</span>' : ''}${state.progress.starred[prob.id] ? '<span class="badge warn">★</span>' : ''}</div>
            </div>`;
          item.addEventListener('click', e => {
            e.stopPropagation();
            selectProblem(prob.id);
          });
          subBody.appendChild(item);
        });
        subDet.appendChild(subBody);
        body.appendChild(subDet);
      });

      const footer = document.createElement('div');
      footer.className = 'toolbarRow';
      const topicFilterBtn = document.createElement('button');
      topicFilterBtn.className = 'ghostBtn';
      topicFilterBtn.textContent = state.filters.selectedTopic === topic ? 'Clear topic filter' : 'Filter to topic';
      topicFilterBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.filters.selectedTopic = state.filters.selectedTopic === topic ? null : topic;
        state.filters.selectedSubtopic = null;
        renderSelectedTopicBadges();
        applyFilters();
      });
      footer.appendChild(topicFilterBtn);
      body.appendChild(footer);

      details.appendChild(body);
      container.appendChild(details);
    });
  }

  function renderSelectedTopicBadges() {
    clearNode(els.selectedTopicBadgeRow);
    if (state.filters.selectedTopic) els.selectedTopicBadgeRow.appendChild(makeBadge(`Topic: ${state.filters.selectedTopic}`, 'soft'));
    if (state.filters.selectedSubtopic) els.selectedTopicBadgeRow.appendChild(makeBadge(`Subtopic: ${state.filters.selectedSubtopic}`, 'soft'));
  }

  function renderChoiceBank(bankEl, type, problem) {
    clearNode(bankEl);
    if (!problem) return;
    if (type === 'start') {
      if (problem.kind !== 'reaction' || problem.mode !== 'missing-start') {
        bankEl.appendChild(makeBadge('Not needed for this problem.', 'soft'));
        return;
      }
      problem.startChoiceOptions.forEach(mid => {
        const card = document.createElement('div');
        card.className = 'choiceCard' + (state.startChoiceSelection === mid ? ' selected' : '');
        const inner = document.createElement('div');
        inner.className = 'overviewMini';
        mountMiniMolecule(inner, mid, 160, 100);
        card.appendChild(inner);
        const label = document.createElement('div');
        label.className = 'smallText';
        label.textContent = getMol(mid).label || '';
        card.appendChild(label);
        card.addEventListener('click', () => {
          state.startChoiceSelection = mid;
          renderChoiceBank(els.startChoiceBank, 'start', problem);
          renderCurrentProblem();
        });
        bankEl.appendChild(card);
      });
      return;
    }
    if (type === 'reagent') {
      if (problem.kind !== 'reaction' || problem.mode !== 'missing-reagent') {
        bankEl.appendChild(makeBadge('Not needed for this problem.', 'soft'));
        return;
      }
      const step = currentStep();
      const choices = step ? (step.reagentChoices || []) : [];
      if (!choices.length) {
        bankEl.appendChild(makeBadge('No reagent bank on this step.', 'soft'));
        return;
      }
      choices.forEach((option, idx) => {
        const key = `${problem.id}::${state.currentStepIndex}`;
        const card = document.createElement('div');
        card.className = 'choiceCard' + (state.reagentSelections[key] === idx ? ' selected' : '');
        const stack = document.createElement('div');
        stack.className = 'reagentStack';
        option.forEach(r => stack.appendChild(renderReagentDescriptor(r)));
        card.appendChild(stack);
        card.addEventListener('click', () => {
          state.reagentSelections[key] = idx;
          renderChoiceBank(els.reagentChoiceBank, 'reagent', problem);
          renderCurrentProblem();
        });
        bankEl.appendChild(card);
      });
      return;
    }
  }

  function currentStartMatches(problem) {
    if (problem.mode !== 'missing-start') return true;
    return state.startChoiceSelection === problem.steps[0].startMolId;
  }

  function currentReagentsMatch(problem) {
    if (problem.kind !== 'reaction' || problem.mode !== 'missing-reagent') return true;
    const step = currentStep();
    const key = `${problem.id}::${state.currentStepIndex}`;
    const idx = state.reagentSelections[key];
    if (idx === undefined || idx === null) return false;
    const chosen = step.reagentChoices[idx] || [];
    return JSON.stringify(chosen) === JSON.stringify(step.reagents);
  }

  function renderCurrentProblem() {
    const problem = currentProblem();
    if (!problem) return;
    renderOverview(problem);
    renderSelectedTopicBadges();
    renderChoiceBank(els.startChoiceBank, 'start', problem);
    renderChoiceBank(els.reagentChoiceBank, 'reagent', problem);
    els.noteBox.value = state.progress.notes[problem.id] || '';
    clearNode(els.solutionPreview);
    els.nameAnswerArea.classList.toggle('hidden', !(problem.kind === 'naming' && problem.direction === 'structure-to-name'));
    els.boardPanel.classList.remove('hidden');
    els.sketchPanel.classList.remove('hidden');
    els.btnCheckMechanism.classList.toggle('hidden', problem.kind !== 'reaction');
    els.btnCheckSketch.classList.toggle('hidden', false);
    if (problem.kind === 'naming') {
      board.reset();
      if (problem.direction === 'structure-to-name') {
        board.renderStaticPrompt(problem.molId, 'Name this structure.');
        sketcher.resetGraph();
        els.sketchPanel.classList.add('hidden');
      } else {
        board.renderTextPrompt(problem.displayName, 'Sketch the named structure.');
        sketcher.resetGraph();
      }
      setStatus('Naming problem ready.', 'warn');
      return;
    }

    els.sketchPanel.classList.remove('hidden');
    const step = currentStep();
    board.renderReactionStep(problem, step, state.currentStepIndex, state.revealActive);
    if (state.revealActive) {
      renderSolutionPreview(step.productMolId, step.note || 'Revealed solution');
    }
    const status = [];
    if (problem.mode === 'missing-start') {
      status.push(currentStartMatches(problem) ? 'Start selected correctly.' : 'Select the correct starting material before checking the mechanism.');
    }
    if (problem.mode === 'missing-reagent') {
      status.push(currentReagentsMatch(problem) ? 'Reagents selected correctly for this step.' : 'Select the reagent set for this step before checking the mechanism.');
    }
    if (!status.length) status.push(`Step ${state.currentStepIndex + 1} of ${problem.stepCount}.`);
    setStatus(status.join(' '), 'warn');
  }

  function setStatus(text, variant = '') {
    els.statusBox.className = `statusBox ${variant}`.trim();
    els.statusBox.textContent = text;
  }

  function renderSolutionPreview(molId, titleText) {
    clearNode(els.solutionPreview);
    const card = document.createElement('div');
    card.className = 'solutionCard';
    const h = document.createElement('div');
    h.className = 'bankTitle';
    h.textContent = titleText || 'Revealed structure';
    card.appendChild(h);
    mountMiniMolecule(card, molId, 220, 140);
    els.solutionPreview.appendChild(card);
  }

  function drawLine(group, x1, y1, x2, y2, opts = {}) {
    group.appendChild(createSvgEl('line', {
      x1, y1, x2, y2,
      stroke: opts.stroke || '#e8eefc',
      'stroke-width': opts.width || 3,
      'stroke-linecap': 'round',
      opacity: opts.opacity || 1
    }));
  }

  function drawText(group, x, y, text, opts = {}) {
    const t = createSvgEl('text', {
      x, y, fill: opts.fill || '#f8fbff', 'font-size': opts.size || 15, 'font-weight': opts.weight || 700,
      'text-anchor': opts.anchor || 'middle', 'dominant-baseline': 'middle'
    });
    t.textContent = text;
    group.appendChild(t);
  }

  function drawWedge(group, x1, y1, x2, y2, opts = {}) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const w = opts.width || 8;
    const path = createSvgEl('path', {
      d: `M ${x1} ${y1} L ${x2 + nx * w} ${y2 + ny * w} L ${x2 - nx * w} ${y2 - ny * w} Z`,
      fill: opts.fill || '#e8eefc'
    });
    group.appendChild(path);
  }

  function drawHashedWedge(group, x1, y1, x2, y2, opts = {}) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const segments = 7;
    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      const px = x1 + dx * t;
      const py = y1 + dy * t;
      const half = (opts.width || 8) * t;
      drawLine(group, px - nx * half, py - ny * half, px + nx * half, py + ny * half, { width: 1.4 });
    }
  }

  function drawBond(group, mol, bond, atomMap, opts = {}) {
    const a1 = atomMap.get(bond.a1);
    const a2 = atomMap.get(bond.a2);
    if (!a1 || !a2) return;
    const x1 = a1.x, y1 = a1.y, x2 = a2.x, y2 = a2.y;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ox = -dy / len * 4;
    const oy = dx / len * 4;

    if (bond.dir === 'BEGINWEDGE') {
      drawWedge(group, x1, y1, x2, y2);
      return;
    }
    if (bond.dir === 'BEGINDASH') {
      drawHashedWedge(group, x1, y1, x2, y2);
      return;
    }

    if (bond.order === 3) {
      drawLine(group, x1, y1, x2, y2);
      drawLine(group, x1 + ox, y1 + oy, x2 + ox, y2 + oy, { width: 2 });
      drawLine(group, x1 - ox, y1 - oy, x2 - ox, y2 - oy, { width: 2 });
      return;
    }
    if (bond.order === 2) {
      drawLine(group, x1 + ox, y1 + oy, x2 + ox, y2 + oy, { width: 2.4 });
      drawLine(group, x1 - ox, y1 - oy, x2 - ox, y2 - oy, { width: 2.4 });
      return;
    }
    if (bond.order === 1.5) {
      drawLine(group, x1, y1, x2, y2, { width: 2.8 });
      return;
    }
    drawLine(group, x1, y1, x2, y2);
  }

  function drawAromaticRings(group, mol, atomMap) {
    (mol.rings || []).filter(r => r.aromatic).forEach(ring => {
      const pts = ring.atoms.map(id => atomMap.get(id)).filter(Boolean);
      if (!pts.length) return;
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      const radius = pts.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / pts.length * 0.45;
      group.appendChild(createSvgEl('circle', {
        cx, cy, r: radius,
        fill: 'none',
        stroke: '#e8eefc',
        'stroke-width': 1.6,
        opacity: 0.95
      }));
    });
  }

  function atomNeedsLabel(atom, force = false) {
    if (force) return true;
    if (atom.el !== 'C') return true;
    return !!atom.charge;
  }

  function drawMolecule(group, mol, transform = { x: 0, y: 0, scale: 1 }, opts = {}) {
    const local = createSvgEl('g', {
      transform: `translate(${transform.x} ${transform.y}) scale(${transform.scale})`
    });
    group.appendChild(local);
    const atomMap = new Map();
    mol.atoms.forEach(a => atomMap.set(a.id, { ...a, x: a.x, y: a.y }));
    mol.bonds.forEach(b => drawBond(local, mol, b, atomMap, opts));
    drawAromaticRings(local, mol, atomMap);
    mol.atoms.forEach(atom => {
      if (atomNeedsLabel(atom, opts.showCarbons)) {
        const lbl = atomLabelFromState({ el: atom.el, h: atom.h, charge: atom.charge, stereo: atom.cip || null, showLabel: atom.el !== 'C' || atom.charge !== 0 });
        if (lbl) {
          const bg = createSvgEl('circle', { cx: atom.x, cy: atom.y, r: 11, fill: '#0b1628' });
          local.appendChild(bg);
          drawText(local, atom.x, atom.y, lbl, { size: 13, weight: 800 });
        }
      }
    });
    return local;
  }

  function sceneBounds(items) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    items.forEach(item => {
      if (item.type !== 'molecule') return;
      const mol = getMol(item.molId);
      const s = item.position.scale || item.scale || 1;
      const x = item.position.x;
      const y = item.position.y;
      minX = Math.min(minX, x + mol.bounds.minX * s);
      minY = Math.min(minY, y + mol.bounds.minY * s);
      maxX = Math.max(maxX, x + mol.bounds.maxX * s);
      maxY = Math.max(maxY, y + mol.bounds.maxY * s);
    });
    if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 300, maxY: 150 };
    return { minX, minY, maxX, maxY };
  }

  function fitCameraToBounds(width, height, bounds, padding = 20) {
    const w = Math.max(10, bounds.maxX - bounds.minX);
    const h = Math.max(10, bounds.maxY - bounds.minY);
    const scale = Math.min((width - padding * 2) / w, (height - padding * 2) / h);
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    return {
      x: width / 2 - cx * scale,
      y: height / 2 - cy * scale,
      scale
    };
  }

  function svgCanvasSize(svg) {
    const vb = svg && svg.viewBox && svg.viewBox.baseVal;
    if (vb && vb.width && vb.height) return { width: vb.width, height: vb.height };
    return { width: svg.clientWidth || 900, height: svg.clientHeight || 520 };
  }

  function clientToSvgPoint(svg, clientX, clientY) {
    if (svg && typeof svg.createSVGPoint === 'function' && svg.getScreenCTM) {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const ctm = svg.getScreenCTM();
      if (ctm) {
        const mapped = pt.matrixTransform(ctm.inverse());
        return { x: mapped.x, y: mapped.y };
      }
    }
    const rect = svg.getBoundingClientRect();
    const vb = svgCanvasSize(svg);
    return {
      x: (clientX - rect.left) * (vb.width / Math.max(rect.width, 1)),
      y: (clientY - rect.top) * (vb.height / Math.max(rect.height, 1))
    };
  }

  function screenDeltaToSvg(svg, dx, dy) {
    const rect = svg.getBoundingClientRect();
    const vb = svgCanvasSize(svg);
    return {
      x: dx * (vb.width / Math.max(rect.width, 1)),
      y: dy * (vb.height / Math.max(rect.height, 1))
    };
  }

  function applyCamera(group, camera) {
    group.setAttribute('transform', `translate(${camera.x} ${camera.y}) scale(${camera.scale})`);
  }

  function zoomCameraAroundPoint(camera, point, factor, minScale = 0.2, maxScale = 6) {
    const worldX = (point.x - camera.x) / camera.scale;
    const worldY = (point.y - camera.y) / camera.scale;
    const nextScale = clamp(camera.scale * factor, minScale, maxScale);
    return {
      x: point.x - worldX * nextScale,
      y: point.y - worldY * nextScale,
      scale: nextScale
    };
  }

  function drawStaticScene(svg, rawItems, opts = {}) {
    const width = opts.width || 180;
    const height = opts.height || 120;
    clearNode(svg);
    const root = createSvgEl('g');
    svg.appendChild(root);

    const items = rawItems.map((item, idx) => {
      if (item.type === 'molecule') {
        return {
          ...item,
          position: { x: item.position.x, y: item.position.y, scale: item.position.scale || 1 }
        };
      }
      return item;
    });
    const bounds = sceneBounds(items);
    const camera = fitCameraToBounds(width, height, bounds, opts.fitPadding || 16);
    applyCamera(root, camera);

    items.forEach(item => {
      if (item.type === 'molecule') {
        drawMolecule(root, getMol(item.molId), item.position);
      } else if (item.type === 'chip') {
        const g = createSvgEl('g', { transform: `translate(${item.position.x} ${item.position.y})` });
        g.appendChild(createSvgEl('rect', { x: -38, y: -14, width: 76, height: 28, rx: 14, fill: '#17305a', stroke: '#325682' }));
        drawText(g, 0, 1, item.text, { size: 12 });
        root.appendChild(g);
      }
    });
  }

  class BoardView {
    constructor(svg) {
      this.svg = svg;
      this.viewport = createSvgEl('g');
      this.content = createSvgEl('g');
      this.overlay = createSvgEl('g');
      this.uiLayer = createSvgEl('g');
      this.viewport.appendChild(this.content);
      this.viewport.appendChild(this.overlay);
      this.svg.appendChild(this.viewport);
      this.svg.appendChild(this.uiLayer);
      this.camera = { x: 0, y: 0, scale: 1 };
      this.hotspots = [];
      this.userArrows = [];
      this.selectedHotspot = null;
      this.panMode = false;
      this.lastDrag = null;
      this.promptText = null;
      this.bind();
    }
    bind() {
      this.svg.addEventListener('pointerdown', e => this.onPointerDown(e));
      this.svg.addEventListener('pointermove', e => this.onPointerMove(e));
      window.addEventListener('pointerup', e => this.onPointerUp(e));
      this.svg.addEventListener('wheel', e => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.08 : 0.92;
        this.zoomAroundEvent(factor, e);
      }, { passive: false });
    }
    reset() {
      this.userArrows = [];
      this.selectedHotspot = null;
      this.promptText = null;
      clearNode(this.content);
      clearNode(this.overlay);
      clearNode(this.uiLayer);
      this.hotspots = [];
      this.camera = { x: 0, y: 0, scale: 1 };
    }
    fit(bounds = null) {
      const size = svgCanvasSize(this.svg);
      const targetBounds = bounds || this.bounds || { minX: 0, minY: 0, maxX: 300, maxY: 150 };
      this.camera = fitCameraToBounds(size.width, size.height, targetBounds, 30);
      applyCamera(this.viewport, this.camera);
    }
    zoomBy(factor) {
      const size = svgCanvasSize(this.svg);
      const center = { x: size.width / 2, y: size.height / 2 };
      this.camera = zoomCameraAroundPoint(this.camera, center, factor, 0.2, 6);
      applyCamera(this.viewport, this.camera);
    }
    clearArrows() {
      this.userArrows = [];
      this.selectedHotspot = null;
      this.renderOverlay();
    }
    undoArrow() {
      this.userArrows.pop();
      this.selectedHotspot = null;
      this.renderOverlay();
    }
    worldFromEvent(e) {
      const point = clientToSvgPoint(this.svg, e.clientX, e.clientY);
      return { x: (point.x - this.camera.x) / this.camera.scale, y: (point.y - this.camera.y) / this.camera.scale };
    }
    zoomAroundEvent(factor, e) {
      const point = clientToSvgPoint(this.svg, e.clientX, e.clientY);
      this.camera = zoomCameraAroundPoint(this.camera, point, factor, 0.2, 6);
      applyCamera(this.viewport, this.camera);
    }
    onPointerDown(e) {
      const world = this.worldFromEvent(e);
      const hit = this.findHotspot(world);
      if (hit) {
        if (!this.selectedHotspot) {
          this.selectedHotspot = hit;
        } else if (this.selectedHotspot.ref !== hit.ref) {
          this.userArrows.push({ source: this.selectedHotspot.ref, target: hit.ref });
          this.selectedHotspot = null;
        } else {
          this.selectedHotspot = null;
        }
        this.renderOverlay();
        return;
      }
      this.lastDrag = { x: e.clientX, y: e.clientY, cameraX: this.camera.x, cameraY: this.camera.y };
      this.panMode = true;
      if (this.svg.setPointerCapture) {
        try { this.svg.setPointerCapture(e.pointerId); } catch (err) {}
      }
    }
    onPointerMove(e) {
      if (!this.panMode || !this.lastDrag) return;
      const delta = screenDeltaToSvg(this.svg, e.clientX - this.lastDrag.x, e.clientY - this.lastDrag.y);
      this.camera.x = this.lastDrag.cameraX + delta.x;
      this.camera.y = this.lastDrag.cameraY + delta.y;
      applyCamera(this.viewport, this.camera);
    }
    onPointerUp(e) {
      this.panMode = false;
      this.lastDrag = null;
      if (e && this.svg.releasePointerCapture) {
        try { this.svg.releasePointerCapture(e.pointerId); } catch (err) {}
      }
    }
    findHotspot(world) {
      let best = null;
      this.hotspots.forEach(hs => {
        const d = Math.hypot(world.x - hs.x, world.y - hs.y);
        const limit = hs.kind === 'bond' ? 11 : 10;
        if (d <= limit && (!best || d < best.dist)) best = { ...hs, dist: d };
      });
      return best;
    }
    renderStaticPrompt(molId, caption) {
      this.reset();
      const items = [{ type: 'molecule', molId, position: { x: 0, y: 0, scale: 1 } }];
      this.bounds = sceneBounds(items);
      drawMolecule(this.content, getMol(molId), { x: 0, y: 0, scale: 1 });
      this.fit(this.bounds);
      if (caption) {
        const cap = createSvgEl('text', { x: 16, y: 24, fill: '#cfe2ff', 'font-size': 16, 'font-weight': 700 });
        cap.textContent = caption;
        this.uiLayer.appendChild(cap);
      }
    }
    renderTextPrompt(text, caption) {
      this.reset();
      const card = createSvgEl('g', { transform: 'translate(450 260)' });
      card.appendChild(createSvgEl('rect', { x: -260, y: -90, width: 520, height: 180, rx: 18, fill: '#10203a', stroke: '#29476f' }));
      drawText(card, 0, -36, caption || 'Name-to-structure', { size: 18, weight: 800 });
      wrapSvgText(card, text, 0, 20, 420, 24, { size: 22, weight: 700 });
      clearNode(this.content);
      this.content.appendChild(card);
      this.bounds = { minX: 180, minY: 140, maxX: 720, maxY: 380 };
      this.fit(this.bounds);
    }
    renderReactionStep(problem, step, stepIndex, reveal = false) {
      this.reset();
      const items = layoutBoardItems(step.boardItems);
      this.bounds = sceneBounds(items);
      items.forEach(item => {
        if (item.type === 'molecule') {
          drawMolecule(this.content, getMol(item.molId), item.position);
          const mol = getMol(item.molId);
          mol.atoms.forEach(atom => {
            const x = item.position.x + atom.x * item.position.scale;
            const y = item.position.y + atom.y * item.position.scale;
            this.hotspots.push({ ref: `${item.id}:a${atom.id}`, x, y, kind: 'atom' });
          });
          mol.bonds.forEach(bond => {
            const a1 = mol.atoms.find(a => a.id === bond.a1);
            const a2 = mol.atoms.find(a => a.id === bond.a2);
            const x = item.position.x + ((a1.x + a2.x) / 2) * item.position.scale;
            const y = item.position.y + ((a1.y + a2.y) / 2) * item.position.scale;
            this.hotspots.push({ ref: `${item.id}:b${bond.id}`, x, y, kind: 'bond' });
          });
        } else if (item.type === 'chip') {
          const g = createSvgEl('g', { transform: `translate(${item.position.x} ${item.position.y})` });
          g.appendChild(createSvgEl('rect', { x: -44, y: -18, width: 88, height: 36, rx: 18, fill: '#17305a', stroke: '#325682' }));
          drawText(g, 0, 1, item.text, { size: 13, weight: 800 });
          this.content.appendChild(g);
          this.hotspots.push({ ref: item.id, x: item.position.x, y: item.position.y, kind: 'chip' });
        }
      });

      const header = createSvgEl('g');
      header.appendChild(createSvgEl('rect', { x: 18, y: 12, width: 250, height: 36, rx: 18, fill: '#10203a', stroke: '#29476f' }));
      drawText(header, 143, 31, `Step ${stepIndex + 1} of ${problem.stepCount}`, { size: 14, weight: 800 });
      this.uiLayer.appendChild(header);

      this.fit(this.bounds);
      this.renderOverlay(reveal ? step.expectedArrows : null);
    }
    renderOverlay(solutionArrows = null) {
      clearNode(this.overlay);
      this.hotspots.forEach(hs => {
        const circle = createSvgEl('circle', {
          cx: hs.x, cy: hs.y,
          r: hs.kind === 'bond' ? 7 : 6,
          fill: this.selectedHotspot && this.selectedHotspot.ref === hs.ref ? '#f7c35f' : '#63b3ff',
          opacity: this.selectedHotspot && this.selectedHotspot.ref === hs.ref ? 0.85 : 0.5,
          stroke: '#f8fbff',
          'stroke-width': 1
        });
        this.overlay.appendChild(circle);
      });
      this.userArrows.forEach(ar => this.drawArrow(ar.source, ar.target, '#63b3ff'));
      if (solutionArrows) {
        solutionArrows.forEach(ar => this.drawArrow(ar.source, ar.target, '#6fe6a8', true));
      }
    }
    drawArrow(sourceRef, targetRef, color, ghost = false) {
      const a = this.hotspots.find(h => h.ref === sourceRef);
      const b = this.hotspots.find(h => h.ref === targetRef);
      if (!a || !b) return;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2 - Math.min(46, Math.max(24, Math.hypot(a.x - b.x, a.y - b.y) * 0.2));
      const path = createSvgEl('path', {
        d: `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`,
        fill: 'none', stroke: color, 'stroke-width': ghost ? 3.5 : 3, opacity: ghost ? 0.9 : 1,
        'stroke-linecap': 'round'
      });
      this.overlay.appendChild(path);
      const angle = Math.atan2(b.y - my, b.x - mx);
      const size = 10;
      const arrow = createSvgEl('path', {
        d: `M ${b.x} ${b.y} L ${b.x - size * Math.cos(angle - Math.PI / 6)} ${b.y - size * Math.sin(angle - Math.PI / 6)} L ${b.x - size * Math.cos(angle + Math.PI / 6)} ${b.y - size * Math.sin(angle + Math.PI / 6)} Z`,
        fill: color, opacity: ghost ? 0.9 : 1
      });
      this.overlay.appendChild(arrow);
    }
    arrowsMatch(expected) {
      if (this.userArrows.length !== expected.length) return false;
      const used = new Array(expected.length).fill(false);
      for (const arrow of this.userArrows) {
        let found = false;
        for (let i = 0; i < expected.length; i++) {
          if (!used[i] && expected[i].source === arrow.source && expected[i].target === arrow.target) {
            used[i] = true;
            found = true;
            break;
          }
        }
        if (!found) return false;
      }
      return true;
    }
  }

  function wrapSvgText(group, text, x, y, maxWidth, lineHeight, opts = {}) {
    const words = text.split(/\s+/);
    let line = '';
    let lines = [];
    const tester = createSvgEl('text', { visibility: 'hidden', 'font-size': opts.size || 16, 'font-weight': opts.weight || 700 });
    group.appendChild(tester);
    words.forEach(word => {
      const test = (line + ' ' + word).trim();
      tester.textContent = test;
      if (tester.getComputedTextLength() > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = test;
      }
    });
    if (line) lines.push(line);
    tester.remove();
    lines.forEach((ln, i) => drawText(group, x, y + i * lineHeight, ln, { size: opts.size || 16, weight: opts.weight || 700 }));
  }

  function layoutBoardItems(boardItems) {
    const substrates = boardItems.filter(i => i.type === 'molecule' && i.role === 'substrate');
    const reagMols = boardItems.filter(i => i.type === 'molecule' && i.role !== 'substrate');
    const chips = boardItems.filter(i => i.type === 'chip');
    const items = [];
    substrates.forEach((item, idx) => {
      items.push({ ...item, position: { x: 180 + idx * 170, y: 260, scale: 1 } });
    });
    reagMols.forEach((item, idx) => {
      items.push({ ...item, position: { x: 520 + (idx % 2) * 150, y: 180 + Math.floor(idx / 2) * 180, scale: 1 } });
    });
    chips.forEach((item, idx) => {
      items.push({ ...item, position: { x: 720, y: 120 + idx * 72, scale: 1 } });
    });
    return items;
  }

  class Sketcher {
    constructor(svg) {
      this.svg = svg;
      this.viewport = createSvgEl('g');
      this.content = createSvgEl('g');
      this.viewport.appendChild(this.content);
      this.svg.appendChild(this.viewport);
      this.camera = { x: 0, y: 0, scale: 1 };
      this.tool = 'select';
      this.graph = { atoms: [], bonds: [] };
      this.selectedAtom = null;
      this.selectedBond = null;
      this.dragging = null;
      this.history = [];
      this.historyIndex = -1;
      this.pendingPreview = null;
      this.bind();
      this.resetGraph();
    }
    bind() {
      this.svg.addEventListener('pointerdown', e => this.onPointerDown(e));
      this.svg.addEventListener('pointermove', e => this.onPointerMove(e));
      window.addEventListener('pointerup', e => this.onPointerUp(e));
      this.svg.addEventListener('dblclick', e => this.onDoubleClick(e));
      this.svg.addEventListener('wheel', e => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.08 : 0.92;
        this.zoomAroundEvent(factor, e);
      }, { passive: false });
    }
    resetGraph() {
      this.graph = { atoms: [], bonds: [] };
      this.selectedAtom = null;
      this.selectedBond = null;
      this.pendingPreview = null;
      this.camera = { x: 450, y: 260, scale: 1 };
      this.pushHistory();
      this.render();
    }
    pushHistory() {
      const snapshot = deepClone(this.graph);
      this.history = this.history.slice(0, this.historyIndex + 1);
      this.history.push(snapshot);
      this.historyIndex = this.history.length - 1;
      if (this.history.length > 60) {
        this.history.shift();
        this.historyIndex -= 1;
      }
    }
    undo() {
      if (this.historyIndex <= 0) return;
      this.historyIndex -= 1;
      this.graph = deepClone(this.history[this.historyIndex]);
      this.render();
    }
    redo() {
      if (this.historyIndex >= this.history.length - 1) return;
      this.historyIndex += 1;
      this.graph = deepClone(this.history[this.historyIndex]);
      this.render();
    }
    setTool(tool) {
      this.tool = tool;
      document.querySelectorAll('.sketchTool').forEach(btn => btn.classList.toggle('activeTool', btn.dataset.tool === tool));
    }
    worldFromEvent(e) {
      const point = clientToSvgPoint(this.svg, e.clientX, e.clientY);
      return { x: (point.x - this.camera.x) / this.camera.scale, y: (point.y - this.camera.y) / this.camera.scale };
    }
    zoomAroundEvent(factor, e) {
      const point = clientToSvgPoint(this.svg, e.clientX, e.clientY);
      this.camera = zoomCameraAroundPoint(this.camera, point, factor, 0.2, 6);
      applyCamera(this.viewport, this.camera);
    }
    fit() {
      const bounds = this.graphBounds();
      const size = svgCanvasSize(this.svg);
      this.camera = fitCameraToBounds(size.width, size.height, bounds, 40);
      applyCamera(this.viewport, this.camera);
    }
    zoomBy(factor) {
      const size = svgCanvasSize(this.svg);
      const center = { x: size.width / 2, y: size.height / 2 };
      this.camera = zoomCameraAroundPoint(this.camera, center, factor, 0.2, 6);
      applyCamera(this.viewport, this.camera);
    }
    graphBounds() {
      if (!this.graph.atoms.length) return { minX: -100, minY: -80, maxX: 100, maxY: 80 };
      const xs = this.graph.atoms.map(a => a.x);
      const ys = this.graph.atoms.map(a => a.y);
      return { minX: Math.min(...xs) - 50, minY: Math.min(...ys) - 50, maxX: Math.max(...xs) + 50, maxY: Math.max(...ys) + 50 };
    }
    hitAtom(world) {
      let best = null;
      this.graph.atoms.forEach(atom => {
        const d = Math.hypot(world.x - atom.x, world.y - atom.y);
        if (d < 12 && (!best || d < best.d)) best = { atom, d };
      });
      return best ? best.atom : null;
    }
    hitBond(world) {
      let best = null;
      this.graph.bonds.forEach(bond => {
        const a1 = this.atomById(bond.a1);
        const a2 = this.atomById(bond.a2);
        const cx = (a1.x + a2.x) / 2;
        const cy = (a1.y + a2.y) / 2;
        const d = Math.hypot(world.x - cx, world.y - cy);
        if (d < 10 && (!best || d < best.d)) best = { bond, d };
      });
      return best ? best.bond : null;
    }
    atomById(id) {
      return this.graph.atoms.find(a => a.id === id);
    }
    bondById(id) {
      return this.graph.bonds.find(b => b.id === id);
    }
    currentBondOrder() {
      if (this.tool === 'single' || this.tool === 'wedge' || this.tool === 'dash') return 1;
      if (this.tool === 'double') return 2;
      if (this.tool === 'triple') return 3;
      if (this.tool === 'aromatic') return 1.5;
      return 1;
    }
    currentBondDir() {
      if (this.tool === 'wedge') return 'BEGINWEDGE';
      if (this.tool === 'dash') return 'BEGINDASH';
      return 'NONE';
    }
    parseAtomInput(raw) {
      const txt = (raw || '').trim();
      if (!txt) return null;
      const out = { el: 'C', charge: 0, h: 0 };
      const upper = txt.replace(/\s+/g, '');
      const m = upper.match(/^([A-Z][a-z]?)(H(\d)?)?([+-]\d*)?$/);
      if (m) {
        out.el = m[1];
        if (m[2]) out.h = m[3] ? Number(m[3]) : 1;
        if (m[4]) out.charge = m[4] === '+' ? 1 : m[4] === '-' ? -1 : Number(m[4]);
        return out;
      }
      const low = txt.toLowerCase();
      if (low === 'oh') return { el: 'O', h: 1, charge: 0 };
      if (low === 'o-') return { el: 'O', h: 0, charge: -1 };
      if (low === 'nh') return { el: 'N', h: 1, charge: 0 };
      if (low === 'nh2') return { el: 'N', h: 2, charge: 0 };
      if (low === 'n+') return { el: 'N', h: 0, charge: 1 };
      return null;
    }
    createAtom(x, y, props = {}) {
      return {
        id: uid('a'),
        x, y,
        el: props.el || 'C',
        charge: props.charge || 0,
        h: props.h || 0,
        stereo: props.stereo || null,
        aromatic: !!props.aromatic,
        showLabel: props.showLabel || props.el && props.el !== 'C'
      };
    }
    createBond(a1, a2, props = {}) {
      return {
        id: uid('b'),
        a1, a2,
        order: props.order || 1,
        aromatic: props.order === 1.5 || props.aromatic || false,
        dir: props.dir || 'NONE',
        stereo: props.stereo || null
      };
    }
    snappedPoint(from, to) {
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      let ang = Math.atan2(dy, dx);
      const snap = Math.PI / 6;
      ang = Math.round(ang / snap) * snap;
      const len = 38;
      return { x: from.x + Math.cos(ang) * len, y: from.y + Math.sin(ang) * len };
    }
    ensureBond(aId, bId, props) {
      if (aId === bId) return;
      const existing = this.graph.bonds.find(b => (b.a1 === aId && b.a2 === bId) || (b.a1 === bId && b.a2 === aId));
      if (existing) {
        existing.order = props.order || existing.order;
        existing.aromatic = existing.order === 1.5;
        existing.dir = props.dir || 'NONE';
      } else {
        this.graph.bonds.push(this.createBond(aId, bId, props));
      }
    }
    onPointerDown(e) {
      const world = this.worldFromEvent(e);
      const atom = this.hitAtom(world);
      const bond = this.hitBond(world);
      this.selectedAtom = atom ? atom.id : null;
      this.selectedBond = !atom && bond ? bond.id : null;

      if (this.tool === 'pan') {
        this.dragging = { mode: 'pan', sx: e.clientX, sy: e.clientY, camX: this.camera.x, camY: this.camera.y };
        if (this.svg.setPointerCapture) {
          try { this.svg.setPointerCapture(e.pointerId); } catch (err) {}
        }
        return;
      }
      if (this.tool === 'erase') {
        if (atom) {
          this.graph.bonds = this.graph.bonds.filter(b => b.a1 !== atom.id && b.a2 !== atom.id);
          this.graph.atoms = this.graph.atoms.filter(a => a.id !== atom.id);
          this.pushHistory();
          this.render();
        } else if (bond) {
          this.graph.bonds = this.graph.bonds.filter(b => b.id !== bond.id);
          this.pushHistory();
          this.render();
        }
        return;
      }

      if (this.tool === 'select') {
        this.render();
        return;
      }

      this.dragging = { mode: 'bond', startAtom: atom ? atom.id : null, startWorld: world };
      if (!atom) {
        const newAtom = this.createAtom(world.x, world.y, this.tool === 'aromatic' ? { aromatic: true } : {});
        this.graph.atoms.push(newAtom);
        this.dragging.startAtom = newAtom.id;
      }
      this.render();
    }
    onPointerMove(e) {
      if (!this.dragging) return;
      if (this.dragging.mode === 'pan') {
        const delta = screenDeltaToSvg(this.svg, e.clientX - this.dragging.sx, e.clientY - this.dragging.sy);
        this.camera.x = this.dragging.camX + delta.x;
        this.camera.y = this.dragging.camY + delta.y;
        applyCamera(this.viewport, this.camera);
        return;
      }
      if (this.dragging.mode === 'bond') {
        const world = this.worldFromEvent(e);
        const from = this.atomById(this.dragging.startAtom);
        this.pendingPreview = { from, to: this.snappedPoint(from, world) };
        this.render();
      }
    }
    onPointerUp(e) {
      if (!this.dragging) return;
      if (this.dragging.mode === 'bond') {
        const world = this.worldFromEvent(e);
        const from = this.atomById(this.dragging.startAtom);
        let target = this.hitAtom(world);
        if (!target) {
          const snap = this.snappedPoint(from, world);
          target = this.createAtom(snap.x, snap.y, this.tool === 'aromatic' ? { aromatic: true } : {});
          this.graph.atoms.push(target);
        }
        this.ensureBond(from.id, target.id, { order: this.currentBondOrder(), dir: this.currentBondDir(), aromatic: this.tool === 'aromatic' });
        this.pushHistory();
      }
      this.dragging = null;
      this.pendingPreview = null;
      if (e && this.svg.releasePointerCapture) {
        try { this.svg.releasePointerCapture(e.pointerId); } catch (err) {}
      }
      this.render();
    }
    onDoubleClick(e) {
      const world = this.worldFromEvent(e);
      const atom = this.hitAtom(world);
      const bond = this.hitBond(world);
      if (atom) {
        openAtomEditor(atom.id);
      } else if (bond) {
        this.selectedBond = bond.id;
        this.render();
      }
    }
    insertRing(kind) {
      const center = { x: 0, y: 0 };
      const radius = 38;
      const sides = 6;
      const startAngle = -Math.PI / 6;
      const atomIds = [];
      for (let i = 0; i < sides; i++) {
        const ang = startAngle + i * (Math.PI * 2 / sides);
        const atom = this.createAtom(center.x + Math.cos(ang) * radius, center.y + Math.sin(ang) * radius, kind === 'benzene' ? { aromatic: true } : {});
        this.graph.atoms.push(atom);
        atomIds.push(atom.id);
      }
      for (let i = 0; i < sides; i++) {
        this.graph.bonds.push(this.createBond(atomIds[i], atomIds[(i + 1) % sides], { order: kind === 'benzene' ? 1.5 : 1, aromatic: kind === 'benzene' }));
      }
      this.pushHistory();
      this.fit();
      this.render();
    }
    applyAtomLabel(atomId, parsed) {
      const atom = this.atomById(atomId);
      if (!atom || !parsed) return;
      atom.el = parsed.el;
      atom.charge = parsed.charge || 0;
      atom.h = parsed.h || 0;
      atom.showLabel = atom.el !== 'C' || atom.charge !== 0 || atom.h > 0;
      this.pushHistory();
      this.render();
    }
    setSelectedStereo(label) {
      if (this.selectedAtom && ['R','S'].includes(label)) {
        const atom = this.atomById(this.selectedAtom);
        if (atom) {
          atom.stereo = label;
          this.pushHistory();
          this.render();
        }
      }
      if (this.selectedBond && ['E','Z'].includes(label)) {
        const bond = this.bondById(this.selectedBond);
        if (bond) {
          bond.stereo = label;
          this.pushHistory();
          this.render();
        }
      }
    }
    loadMolecule(mid) {
      const mol = getMol(mid);
      this.graph = {
        atoms: mol.atoms.map(a => ({
          id: uid('a'),
          x: a.x,
          y: a.y,
          el: a.el,
          charge: a.charge,
          h: a.h,
          stereo: a.cip || null,
          aromatic: a.aromatic,
          showLabel: a.el !== 'C' || a.charge !== 0
        })),
        bonds: []
      };
      const atomIdMap = new Map();
      mol.atoms.forEach((a, idx) => atomIdMap.set(a.id, this.graph.atoms[idx].id));
      mol.bonds.forEach(b => {
        this.graph.bonds.push({
          id: uid('b'),
          a1: atomIdMap.get(b.a1),
          a2: atomIdMap.get(b.a2),
          order: b.order,
          aromatic: b.aromatic,
          dir: b.dir,
          stereo: expectedBondStereo(b)
        });
      });
      this.pushHistory();
      this.fit();
      this.render();
    }
    render() {
      clearNode(this.content);
      const g = createSvgEl('g');
      this.content.appendChild(g);
      const atomMap = new Map(this.graph.atoms.map(a => [a.id, a]));
      // bonds
      this.graph.bonds.forEach(bond => {
        const fakeMol = { bonds: [bond], atoms: this.graph.atoms, rings: detectSketchRings(this.graph) };
        drawBond(g, fakeMol, bond, atomMap);
      });
      drawAromaticRings(g, { rings: detectSketchRings(this.graph).filter(r => r.aromatic) }, atomMap);
      // preview
      if (this.pendingPreview && this.pendingPreview.from && this.pendingPreview.to) {
        drawLine(g, this.pendingPreview.from.x, this.pendingPreview.from.y, this.pendingPreview.to.x, this.pendingPreview.to.y, { stroke: '#63b3ff', width: 2, opacity: 0.6 });
      }
      // atoms
      this.graph.atoms.forEach(atom => {
        const selected = this.selectedAtom === atom.id;
        g.appendChild(createSvgEl('circle', { cx: atom.x, cy: atom.y, r: 8, fill: selected ? '#f7c35f' : '#63b3ff', opacity: 0.3, stroke: '#d6e7ff', 'stroke-width': 1 }));
        const lbl = atomLabelFromState(atom);
        if (lbl) {
          const bg = createSvgEl('circle', { cx: atom.x, cy: atom.y, r: 11, fill: '#0b1628' });
          g.appendChild(bg);
          drawText(g, atom.x, atom.y, lbl, { size: 13 });
        }
      });
      // selected bond highlight
      if (this.selectedBond) {
        const bond = this.bondById(this.selectedBond);
        if (bond) {
          const a1 = atomMap.get(bond.a1);
          const a2 = atomMap.get(bond.a2);
          drawLine(g, a1.x, a1.y, a2.x, a2.y, { stroke: '#f7c35f', width: 6, opacity: 0.35 });
        }
      }
      applyCamera(this.viewport, this.camera);
    }
    graphForMatching() {
      return {
        atoms: this.graph.atoms.map(a => ({ id: a.id, el: a.el, charge: a.charge || 0, h: a.h || 0, aromatic: !!a.aromatic, stereo: a.stereo || null })),
        bonds: this.graph.bonds.map(b => ({ a1: b.a1, a2: b.a2, order: b.order, aromatic: !!b.aromatic, stereo: b.stereo || null }))
      };
    }
  }

  function detectSketchRings(graph) {
    // very small helper: detect simple 6-member aromatic ring from aromatic bonds for rendering circles
    const aromaticBonds = graph.bonds.filter(b => b.aromatic || b.order === 1.5);
    const atomSet = new Set(aromaticBonds.flatMap(b => [b.a1, b.a2]));
    if (atomSet.size === 6 && aromaticBonds.length === 6) return [{ atoms: [...atomSet], aromatic: true }];
    return [];
  }

  function graphFromExpectedMol(mid) {
    const mol = getMol(mid);
    return {
      atoms: mol.atoms.map(a => ({ id: a.id, el: a.el, charge: a.charge || 0, h: a.h || 0, aromatic: !!a.aromatic, stereo: a.cip || null })),
      bonds: mol.bonds.map(b => ({ a1: b.a1, a2: b.a2, order: b.order, aromatic: !!b.aromatic, stereo: expectedBondStereo(b) }))
    };
  }

  function graphMatch(userGraph, expectedGraph) {
    const uAtoms = userGraph.atoms.filter(a => degreeOf(userGraph, a.id) > 0 || a.el !== 'C' || a.charge !== 0);
    const eAtoms = expectedGraph.atoms;
    if (uAtoms.length !== eAtoms.length) {
      return { ok: false, message: `Atom count mismatch: drew ${uAtoms.length}, expected ${eAtoms.length}.` };
    }
    if (userGraph.bonds.length !== expectedGraph.bonds.length) {
      return { ok: false, message: `Bond count mismatch: drew ${userGraph.bonds.length}, expected ${expectedGraph.bonds.length}.` };
    }
    const uAdj = adjacency(userGraph, uAtoms.map(a => a.id));
    const eAdj = adjacency(expectedGraph, eAtoms.map(a => a.id));

    const eOrder = eAtoms.slice().sort((a,b) => candidateKey(a, expectedGraph).localeCompare(candidateKey(b, expectedGraph)));
    const candidates = new Map();
    eOrder.forEach(ea => {
      const cand = uAtoms.filter(ua => atomCompatible(ua, ea, userGraph, expectedGraph));
      candidates.set(ea.id, cand.map(c => c.id));
    });

    const mapping = new Map();
    const used = new Set();
    let failure = null;

    function backtrack(idx) {
      if (idx === eOrder.length) return true;
      const eAtom = eOrder
        .filter(a => !mapping.has(a.id))
        .sort((a,b) => (candidates.get(a.id).length - candidates.get(b.id).length))[0];
      for (const uId of candidates.get(eAtom.id)) {
        if (used.has(uId)) continue;
        if (!localBondsCompatible(uId, eAtom.id)) continue;
        mapping.set(eAtom.id, uId);
        used.add(uId);
        if (backtrack(idx + 1)) return true;
        mapping.delete(eAtom.id);
        used.delete(uId);
      }
      return false;
    }

    function localBondsCompatible(uId, eId) {
      for (const [mappedEId, mappedUId] of mapping.entries()) {
        const eb = eAdj.get(edgeKey(eId, mappedEId));
        const ub = uAdj.get(edgeKey(uId, mappedUId));
        if ((!!eb) !== (!!ub)) return false;
        if (eb && ub && !bondCompatible(ub, eb)) return false;
      }
      return true;
    }

    const ok = backtrack(0);
    if (!ok) return { ok: false, message: 'Connectivity or stereochemistry does not match the expected structure.' };

    // check stereo specifically
    for (const eAtom of eAtoms) {
      const uAtom = uAtoms.find(a => a.id === mapping.get(eAtom.id));
      if (eAtom.stereo && uAtom && uAtom.stereo !== eAtom.stereo) {
        return { ok: false, message: `Connectivity is close, but the stereochemistry at one center is wrong or missing.` };
      }
    }
    for (const eBond of expectedGraph.bonds) {
      const uA1 = mapping.get(eBond.a1);
      const uA2 = mapping.get(eBond.a2);
      const uBond = userGraph.bonds.find(b => edgeKey(b.a1, b.a2) === edgeKey(uA1, uA2));
      if (eBond.stereo && uBond && uBond.stereo !== eBond.stereo) {
        return { ok: false, message: 'Connectivity is close, but an E/Z descriptor is wrong or missing.' };
      }
    }
    return { ok: true, message: 'Correct structure.' };
  }

  function edgeKey(a, b) {
    return [a, b].sort().join('::');
  }

  function adjacency(graph, atomIds) {
    const map = new Map();
    graph.bonds.forEach(b => map.set(edgeKey(b.a1, b.a2), b));
    return map;
  }

  function degreeOf(graph, atomId) {
    return graph.bonds.filter(b => b.a1 === atomId || b.a2 === atomId).length;
  }

  function candidateKey(atom, graph) {
    return `${atom.el}|${atom.charge}|${degreeOf(graph, atom.id)}|${atom.aromatic ? 1 : 0}`;
  }

  function atomCompatible(u, e, uGraph, eGraph) {
    if (u.el !== e.el) return false;
    if ((u.charge || 0) !== (e.charge || 0)) return false;
    if (!!u.aromatic !== !!e.aromatic) return false;
    if (degreeOf(uGraph, u.id) !== degreeOf(eGraph, e.id)) return false;
    if (e.el !== 'C' && (u.h || 0) !== (e.h || 0)) return false;
    return true;
  }

  function bondCompatible(u, e) {
    if (!!u.aromatic !== !!e.aromatic) return false;
    if (u.order !== e.order) return false;
    return true;
  }

  function bindUI() {
    els.quickStats = document.getElementById('quickStats');
    els.reactionLibrary = document.getElementById('reactionLibrary');
    els.namingLibrary = document.getElementById('namingLibrary');
    els.noteBox = document.getElementById('noteBox');
    els.problemTitle = document.getElementById('problemTitle');
    els.problemMeta = document.getElementById('problemMeta');
    els.promptText = document.getElementById('promptText');
    els.overviewStart = document.getElementById('overviewStart');
    els.overviewReagents = document.getElementById('overviewReagents');
    els.overviewTarget = document.getElementById('overviewTarget');
    els.boardSvg = document.getElementById('boardSvg');
    els.sketchSvg = document.getElementById('sketchSvg');
    els.startChoiceBank = document.getElementById('startChoiceBank');
    els.reagentChoiceBank = document.getElementById('reagentChoiceBank');
    els.nameAnswerArea = document.getElementById('nameAnswerArea');
    els.nameAnswerInput = document.getElementById('nameAnswerInput');
    els.statusBox = document.getElementById('statusBox');
    els.solutionPreview = document.getElementById('solutionPreview');
    els.boardPanel = document.querySelector('.boardPanel');
    els.sketchPanel = document.querySelector('.sketchPanel');
    els.btnCheckMechanism = document.getElementById('btnCheckMechanism');
    els.btnCheckSketch = document.getElementById('btnCheckSketch');
    els.btnLoadSolutionToSketcher = document.getElementById('btnLoadSolutionToSketcher');
    els.btnHint = document.getElementById('btnHint');
    els.btnReveal = document.getElementById('btnReveal');
    els.btnRandom = document.getElementById('btnRandom');
    els.btnSmart = document.getElementById('btnSmart');
    els.btnNext = document.getElementById('btnNext');
    els.btnPracticeTab = document.getElementById('btnPracticeTab');
    els.btnDashboardTab = document.getElementById('btnDashboardTab');
    els.practiceView = document.getElementById('practiceView');
    els.dashboardView = document.getElementById('dashboardView');
    els.curriculumRoadmap = document.getElementById('curriculumRoadmap');
    els.dashboardSummary = document.getElementById('dashboardSummary');
    els.topicCompetence = document.getElementById('topicCompetence');
    els.blindSpotCards = document.getElementById('blindSpotCards');
    els.recentActivity = document.getElementById('recentActivity');
    els.atomEditor = document.getElementById('atomEditor');
    els.atomEditorInput = document.getElementById('atomEditorInput');
    els.selectedTopicBadgeRow = document.getElementById('selectedTopicBadgeRow');

    board = new BoardView(els.boardSvg);
    sketcher = new Sketcher(els.sketchSvg);

    document.querySelectorAll('[data-filter="kind"]').forEach(el => bindCheckSet(el, state.filters.kind));
    document.querySelectorAll('[data-filter="difficulty"]').forEach(el => bindCheckSet(el, state.filters.difficulty));
    document.querySelectorAll('[data-filter="mode"]').forEach(el => bindCheckSet(el, state.filters.mode));
    document.querySelectorAll('[data-filter="stepBand"]').forEach(el => bindCheckSet(el, state.filters.stepBand));

    document.getElementById('filterUnsolvedOnly').checked = state.filters.unsolvedOnly;
    document.getElementById('filterStarredOnly').checked = state.filters.starredOnly;
    document.getElementById('filterNamingOnlyAfterCore').checked = state.smartPrefs.namingAfterCore;

    document.getElementById('filterUnsolvedOnly').addEventListener('change', e => { state.filters.unsolvedOnly = e.target.checked; applyFilters(); });
    document.getElementById('filterStarredOnly').addEventListener('change', e => { state.filters.starredOnly = e.target.checked; applyFilters(); });
    document.getElementById('filterNamingOnlyAfterCore').addEventListener('change', e => { state.smartPrefs.namingAfterCore = e.target.checked; });

    els.btnRandom.addEventListener('click', loadRandomProblem);
    els.btnNext.addEventListener('click', handleNextProblem);
    els.btnHint.addEventListener('click', () => {
      const problem = currentProblem();
      if (!problem) return;
      markHintUsed();
      if (problem.kind === 'reaction') setStatus(currentStep().hint || 'Think about the most electron-rich source and the most electrophilic target.', 'warn');
      else setStatus(problem.tips || 'Check the highest-priority functional group, numbering, and stereodescriptors.', 'warn');
    });
    els.btnReveal.addEventListener('click', () => {
      const problem = currentProblem();
      if (!problem) return;
      markRevealUsed();
      state.revealActive = true;
      if (problem.kind === 'reaction') {
        renderSolutionPreview(currentStep().productMolId, currentStep().note || 'Revealed product');
        board.renderReactionStep(problem, currentStep(), state.currentStepIndex, true);
        setStatus('Revealed. The expected key move is shown in green and the product is centered in the solution panel.', 'warn');
      } else if (problem.direction === 'structure-to-name') {
        setStatus(`Revealed: ${problem.displayName}`, 'warn');
      } else {
        renderSolutionPreview(problem.molId, `Revealed: ${problem.displayName}`);
        setStatus('Revealed structure shown below.', 'warn');
      }
    });
    els.btnCheckMechanism.addEventListener('click', checkMechanism);
    els.btnCheckSketch.addEventListener('click', checkSketchOrFinish);
    document.getElementById('btnCheckName').addEventListener('click', checkNameAnswer);
    els.btnLoadSolutionToSketcher.addEventListener('click', () => {
      const problem = currentProblem();
      if (!problem) return;
      if (problem.kind === 'reaction') sketcher.loadMolecule(currentStep().productMolId);
      else sketcher.loadMolecule(problem.molId);
      setStatus('Loaded the revealed structure into the sketcher.', 'warn');
    });

    document.getElementById('btnSaveNote').addEventListener('click', () => {
      if (!state.currentProblemId) return;
      state.progress.notes[state.currentProblemId] = els.noteBox.value;
      saveProgress();
      setStatus('Note saved.', 'warn');
    });
    document.getElementById('btnStar').addEventListener('click', () => {
      toggleStar(state.currentProblemId);
      renderLibraries();
      renderQuickStats();
    });

    els.btnPracticeTab.addEventListener('click', () => switchTab('practice'));
    els.btnDashboardTab.addEventListener('click', () => switchTab('dashboard'));

    document.querySelectorAll('.sketchTool').forEach(btn => btn.addEventListener('click', () => sketcher.setTool(btn.dataset.tool)));
    document.getElementById('btnRingBenzene').addEventListener('click', () => sketcher.insertRing('benzene'));
    document.getElementById('btnRingCyclohex').addEventListener('click', () => sketcher.insertRing('cyclohexane'));
    document.getElementById('btnLabelAtom').addEventListener('click', () => {
      if (sketcher.selectedAtom) openAtomEditor(sketcher.selectedAtom);
      else setStatus('Select an atom first.', 'warn');
    });
    document.getElementById('btnStereoR').addEventListener('click', () => sketcher.setSelectedStereo('R'));
    document.getElementById('btnStereoS').addEventListener('click', () => sketcher.setSelectedStereo('S'));
    document.getElementById('btnStereoE').addEventListener('click', () => sketcher.setSelectedStereo('E'));
    document.getElementById('btnStereoZ').addEventListener('click', () => sketcher.setSelectedStereo('Z'));
    document.getElementById('sketchUndo').addEventListener('click', () => sketcher.undo());
    document.getElementById('sketchRedo').addEventListener('click', () => sketcher.redo());
    document.getElementById('sketchClear').addEventListener('click', () => sketcher.resetGraph());
    document.getElementById('sketchFit').addEventListener('click', () => sketcher.fit());
    document.getElementById('sketchZoomIn').addEventListener('click', () => sketcher.zoomBy(1.1));
    document.getElementById('sketchZoomOut').addEventListener('click', () => sketcher.zoomBy(0.9));
    document.getElementById('boardFit').addEventListener('click', () => board.fit());
    document.getElementById('boardZoomIn').addEventListener('click', () => board.zoomBy(1.1));
    document.getElementById('boardZoomOut').addEventListener('click', () => board.zoomBy(0.9));
    document.getElementById('boardClearArrows').addEventListener('click', () => board.clearArrows());
    document.getElementById('boardUndoArrow').addEventListener('click', () => board.undoArrow());
    document.getElementById('btnFitAll').addEventListener('click', () => { board.fit(); sketcher.fit(); });

    document.getElementById('atomEditorOk').addEventListener('click', applyAtomEditor);
    document.getElementById('atomEditorCancel').addEventListener('click', closeAtomEditor);

    els.btnSmart.addEventListener('click', () => {
      state.progress.smart.enabled = !state.progress.smart.enabled;
      state.smartMode = state.progress.smart.enabled;
      els.btnSmart.textContent = state.progress.smart.enabled ? 'Stop smart mode' : 'Start smart mode';
      saveProgress();
      renderQuickStats();
      if (state.progress.smart.enabled) {
        const next = pickSmartProblem();
        if (next) selectProblem(next.id);
      }
    });
  }

  function bindCheckSet(input, setRef) {
    input.checked = setRef.has(input.value);
    input.addEventListener('change', e => {
      if (e.target.checked) setRef.add(e.target.value);
      else setRef.delete(e.target.value);
      applyFilters();
    });
  }

  function openAtomEditor(atomId) {
    atomEditContext = atomId;
    els.atomEditor.classList.remove('hidden');
    els.atomEditorInput.value = '';
    els.atomEditorInput.focus();
  }

  function closeAtomEditor() {
    atomEditContext = null;
    els.atomEditor.classList.add('hidden');
  }

  function applyAtomEditor() {
    if (!atomEditContext) return closeAtomEditor();
    const parsed = sketcher.parseAtomInput(els.atomEditorInput.value);
    if (!parsed) {
      setStatus('Could not parse that atom label. Try O, O-, OH, N, NH2, Cl, Br, etc.', 'bad');
      return;
    }
    sketcher.applyAtomLabel(atomEditContext, parsed);
    closeAtomEditor();
  }

  function checkMechanism() {
    const problem = currentProblem();
    if (!problem || problem.kind !== 'reaction') return;
    if (!currentStartMatches(problem)) {
      setStatus('Select the correct starting material first.', 'bad');
      return;
    }
    if (!currentReagentsMatch(problem)) {
      setStatus('Select the correct reagent set for this step first.', 'bad');
      return;
    }
    const step = currentStep();
    const ok = board.arrowsMatch(step.expectedArrows);
    markAttempt(problem.id, ok);
    if (ok) {
      state.boardSolvedForStep = true;
      setStatus('Mechanism step is correct. Sketch the product/intermediate and check the structure to continue.', 'good');
    } else {
      setStatus('Mechanism not correct for this step. Re-check the electron source and target.', 'bad');
    }
    renderDashboard();
  }

  function checkNameAnswer() {
    const problem = currentProblem();
    if (!problem || problem.kind !== 'naming' || problem.direction !== 'structure-to-name') return;
    const result = gradeNameAnswer(els.nameAnswerInput.value, problem.accepted);
    markAttempt(problem.id, result.ok);
    if (result.ok) {
      const p = getProblemProgress(problem.id);
      const wasFirstPass = p.solvedCount === 0 && p.incorrectChecks === 0 && p.hints === 0 && p.reveals === 0;
      markProblemSolved(problem.id, wasFirstPass);
      recordRecent({ id: problem.id, title: problem.title || problem.displayName, correct: true, topic: problem.topic });
      setStatus(result.message, 'good');
      renderQuickStats();
      renderLibraries();
      renderDashboard();
      if (state.progress.smart.enabled) {
        setTimeout(handleNextProblem, 120);
      }
    } else {
      setStatus(result.message, 'bad');
      renderDashboard();
    }
  }

  function checkSketchOrFinish() {
    const problem = currentProblem();
    if (!problem) return;

    if (problem.kind === 'naming') {
      if (problem.direction === 'structure-to-name') {
        return checkNameAnswer();
      }
      const result = graphMatch(sketcher.graphForMatching(), graphFromExpectedMol(problem.molId));
      markAttempt(problem.id, result.ok);
      if (result.ok) {
        const p = getProblemProgress(problem.id);
        const wasFirstPass = p.solvedCount === 0 && p.incorrectChecks === 0 && p.hints === 0 && p.reveals === 0;
        markProblemSolved(problem.id, wasFirstPass);
        recordRecent({ id: problem.id, title: problem.displayName, correct: true, topic: problem.topic });
        setStatus(result.message, 'good');
        renderQuickStats();
        renderLibraries();
        renderDashboard();
        if (state.progress.smart.enabled) setTimeout(handleNextProblem, 120);
      } else {
        setStatus(result.message, 'bad');
      }
      return;
    }

    if (!state.boardSolvedForStep) {
      setStatus('Check the mechanism for the current step first.', 'bad');
      return;
    }
    const step = currentStep();
    const result = graphMatch(sketcher.graphForMatching(), graphFromExpectedMol(step.productMolId));
    markAttempt(problem.id, result.ok);
    if (!result.ok) {
      setStatus(result.message, 'bad');
      return;
    }
    setStatus(`Step ${state.currentStepIndex + 1} solved.`, 'good');
    if (state.currentStepIndex < problem.steps.length - 1) {
      state.currentStepIndex += 1;
      state.boardSolvedForStep = false;
      sketcher.resetGraph();
      board.clearArrows();
      renderCurrentProblem();
      renderDashboard();
      return;
    }
    const prog = getProblemProgress(problem.id);
    const wasFirstPass = prog.solvedCount === 0 && prog.incorrectChecks === 0 && prog.hints === 0 && prog.reveals === 0;
    markProblemSolved(problem.id, wasFirstPass);
    recordRecent({ id: problem.id, title: problem.title, correct: true, topic: problem.topic });
    setStatus('Problem solved.', 'good');
    renderQuickStats();
    renderLibraries();
    renderDashboard();
    if (state.progress.smart.enabled) setTimeout(handleNextProblem, 120);
  }

  function handleNextProblem() {
    if (state.progress.smart.enabled) {
      const next = pickSmartProblem();
      if (next) {
        selectProblem(next.id);
        return;
      }
    }
    loadRandomProblem();
  }

  function loadRandomProblem() {
    const pool = state.filteredProblemIds.length ? state.filteredProblemIds : ALL_PROBLEMS.map(p => p.id);
    const unsolved = pool.filter(id => !isSolved(id));
    const target = (unsolved.length ? unsolved : pool);
    const chosen = target[Math.floor(Math.random() * target.length)];
    if (chosen) selectProblem(chosen);
  }

  function smartDifficultyAdvance(topic, difficulty) {
    const probs = getProblemsForTopicAndDifficulty(topic, difficulty);
    if (!probs.length) return false;
    let solved = 0, attempts = 0, incorrect = 0;
    probs.forEach(p => {
      const prog = state.progress.perProblem[p.id];
      if (!prog) return;
      solved += prog.solvedCount > 0 ? 1 : 0;
      attempts += prog.attempts;
      incorrect += prog.incorrectChecks;
    });
    const accuracy = attempts ? 1 - incorrect / attempts : 0;
    const coverage = solved / probs.length;
    const threshold = difficulty === 'easy' ? 0.32 : difficulty === 'medium' ? 0.28 : 0.24;
    const accuracyThreshold = difficulty === 'easy' ? 0.70 : difficulty === 'medium' ? 0.72 : 0.74;
    return coverage >= threshold && accuracy >= accuracyThreshold;
  }

  function pickSmartProblem() {
    const smart = state.progress.smart;
    const difficulties = ['easy','medium','hard'];
    let topicIndex = smart.topicIndex || 0;
    let difficultyStage = smart.difficultyStage || 'easy';

    // spaced review occasionally
    if (Math.random() < 0.12) {
      const weak = weakSubtopics(1)[0];
      if (weak) {
        const reviewPool = ALL_PROBLEMS.filter(p => p.subtopic === weak.subtopic && !isSolved(p.id));
        if (reviewPool.length) return reviewPool[Math.floor(Math.random() * reviewPool.length)];
      }
    }

    const currentTopic = TOPIC_ORDER[topicIndex] || TOPIC_ORDER[0];
    if (smartDifficultyAdvance(currentTopic, difficultyStage)) {
      const idx = difficulties.indexOf(difficultyStage);
      if (idx < difficulties.length - 1) {
        difficultyStage = difficulties[idx + 1];
      } else if (topicIndex < TOPIC_ORDER.length - 1) {
        topicIndex += 1;
        difficultyStage = 'easy';
      }
      smart.topicIndex = topicIndex;
      smart.difficultyStage = difficultyStage;
      saveProgress();
    }

    const targetTopic = TOPIC_ORDER[topicIndex];
    let pool = ALL_PROBLEMS.filter(p => p.topic === targetTopic && p.difficulty === difficultyStage && !isSolved(p.id));
    if (state.smartPrefs.namingAfterCore && targetTopic === 'IUPAC naming') {
      pool = pool.filter(p => p.kind === 'naming');
    }
    if (!pool.length) {
      pool = ALL_PROBLEMS.filter(p => p.topic === targetTopic && !isSolved(p.id));
    }
    if (!pool.length) {
      pool = state.filteredProblemIds.map(problemById).filter(Boolean);
    }
    return pool[Math.floor(Math.random() * pool.length)] || ALL_PROBLEMS[0];
  }

  function renderDashboard() {
    renderSummaryCards();
    renderRoadmap();
    renderTopicCompetence();
    renderBlindSpots();
    renderRecentActivity();
  }

  function renderSummaryCards() {
    clearNode(els.dashboardSummary);
    const solved = ALL_PROBLEMS.filter(p => isSolved(p.id)).length;
    const total = ALL_PROBLEMS.length;
    const recent = state.progress.recent.slice(0, 20);
    const recentAcc = recent.length ? Math.round(100 * recent.filter(r => r.correct).length / recent.length) : 0;
    const starred = Object.keys(state.progress.starred).length;
    const smart = state.progress.smart;
    const cards = [
      { label: 'Solved', value: `${solved}/${total}` },
      { label: 'Recent accuracy', value: `${recentAcc}%` },
      { label: 'Starred', value: `${starred}` },
      { label: 'Smart focus', value: smart.enabled ? `${TOPIC_ORDER[smart.topicIndex] || TOPIC_ORDER[0]} · ${titleCase(smart.difficultyStage)}` : 'Off' }
    ];
    cards.forEach(c => {
      const card = document.createElement('div');
      card.className = 'summaryCard';
      card.innerHTML = `<div class="summaryValue">${c.value}</div><div class="summaryLabel">${c.label}</div>`;
      els.dashboardSummary.appendChild(card);
    });
  }

  function renderRoadmap() {
    clearNode(els.curriculumRoadmap);
    TOPIC_ORDER.forEach(topic => {
      const comp = computeTopicCompetence(topic);
      const step = document.createElement('div');
      step.className = 'roadmapStep';
      step.innerHTML = `
        <div class="roadmapTitle">${topic}</div>
        <div class="smallText">${comp.solved}/${comp.total} solved</div>
        <div class="progressBar"><div class="progressFill" style="width:${Math.round(comp.score * 100)}%"></div></div>
      `;
      els.curriculumRoadmap.appendChild(step);
    });
  }

  function renderTopicCompetence() {
    clearNode(els.topicCompetence);
    TOPIC_ORDER.forEach(topic => {
      const comp = computeTopicCompetence(topic);
      const card = document.createElement('div');
      card.className = 'topicCard';
      const tips = (DATA.topicTips[topic] || []).slice(0, 2).map(t => `<li>${t}</li>`).join('');
      card.innerHTML = `
        <div class="topicMeta"><h4>${topic}</h4><span class="countPill">${Math.round(comp.score * 100)}%</span></div>
        <div class="smallText">Solved ${comp.solved}/${comp.total} · accuracy ${Math.round(comp.accuracy * 100)}%</div>
        <div class="competenceBar"><div class="progressFill" style="width:${Math.round(comp.score * 100)}%"></div></div>
        <ul class="smallText">${tips}</ul>
      `;
      els.topicCompetence.appendChild(card);
    });
  }

  function renderBlindSpots() {
    clearNode(els.blindSpotCards);
    weakSubtopics(6).forEach(item => {
      const card = document.createElement('div');
      card.className = 'blindCard';
      const topicTips = DATA.topicTips[item.topic] || [];
      card.innerHTML = `
        <div class="bankTitle">${item.subtopic}</div>
        <div class="smallText">${item.topic}</div>
        <div class="smallText">Coverage ${Math.round((item.solved / Math.max(1, item.total)) * 100)}% · accuracy ${item.attempts ? Math.round((1 - item.incorrect / item.attempts) * 100) : 0}%</div>
        <ul class="smallText">${topicTips.slice(0,2).map(t => `<li>${t}</li>`).join('')}</ul>
      `;
      els.blindSpotCards.appendChild(card);
    });
  }

  function renderRecentActivity() {
    clearNode(els.recentActivity);
    if (!state.progress.recent.length) {
      els.recentActivity.appendChild(makeBadge('No recent solved problems yet.', 'soft'));
      return;
    }
    state.progress.recent.slice(0, 12).forEach(row => {
      const div = document.createElement('div');
      div.className = 'recentRow';
      div.innerHTML = `<div><strong>${row.title || row.id}</strong><div class="smallText">${row.topic}</div></div><div class="smallText">${new Date(row.timestamp).toLocaleString()}</div>`;
      els.recentActivity.appendChild(div);
    });
  }

  function init() {
    bindUI();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW failed', err));
    }
    state.progress.smart.enabled = !!state.progress.smart.enabled;
    els.btnSmart.textContent = state.progress.smart.enabled ? 'Stop smart mode' : 'Start smart mode';
    renderSelectedTopicBadges();
    applyFilters();
    if (!state.currentProblemId && ALL_PROBLEMS.length) state.currentProblemId = ALL_PROBLEMS[0].id;
    if (state.currentProblemId) renderCurrentProblem();
    renderDashboard();
  }

  document.addEventListener('DOMContentLoaded', init);

  function switchTab(tab) {
    state.currentTab = tab;
    els.practiceView.classList.toggle('hidden', tab !== 'practice');
    els.dashboardView.classList.toggle('hidden', tab !== 'dashboard');
    els.btnPracticeTab.classList.toggle('activeTab', tab === 'practice');
    els.btnDashboardTab.classList.toggle('activeTab', tab === 'dashboard');
  }
})();
