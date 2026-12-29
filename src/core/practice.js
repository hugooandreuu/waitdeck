// Classic script shared by the demo and the tests. No storage, clock outside
// the decision screen, chat access or transport.
(() => {
  "use strict";
  const actions = ["solo", "parallel", "contract", "review"];
  function suggestion({ facts, settings }) {
    const action = globalThis.WaitdeckCoach.assess(facts, settings);
    // Continuity only. Token counts and quota do not establish quality.
    const model = action === "solo" && globalThis.WaitdeckCatalog.validModel(facts.modelId) ? facts.modelId : null;
    return { action, model };
  }

  const randomUnit = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
  function shuffle(items, random) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  function begin(sets, now = () => performance.now(), reverse, random = randomUnit) {
    const rounds = sets.map(scenes => shuffle(scenes, random));
    if (reverse ?? (random() < .5)) rounds.reverse();
    const scores = rounds.map(() => ({ answers: [], correct: 0, steps: 0, activeMs: 0, hints: 0 }));
    let pass = 0, choice = null, hint = false, started = now();
    let order = shuffle(actions, random), feedback = null;
    const current = () => feedback ? null : rounds[pass][scores[pass].answers.length] ?? null;
    const active = () => current() && started !== null;
    function pause() {
      if (!active()) return;
      scores[pass].activeMs += Math.max(0, now() - started);
      started = null;
    }
    function resume() {
      if (current() && started === null) started = now();
    }
    return {
      current, pause, resume,
      get pass() { return pass; },
      get index() { return scores[pass].answers.length; },
      get choice() { return choice; },
      get hint() { return hint; },
      get order() { return [...order]; },
      get feedback() { return feedback; },
      // The decision view receives neither the key nor computed advice.
      get task() {
        const scene = current();
        if (!scene) return null;
        const { code, project, files, tools, facts } = scene;
        return { code, project, files, tools, lines: facts.review };
      },
      pick(action) {
        if (!active() || !actions.includes(action) || choice === action) return false;
        scores[pass].steps++;
        choice = action;
        return true;
      },
      reveal() {
        if (!active() || !pass || hint) return false;
        scores[pass].steps++;
        scores[pass].hints++;
        hint = true;
        return true;
      },
      commit() {
        if (!active() || !choice) return false;
        pause();
        const scene = current(), correct = choice === scene.expected;
        const score = scores[pass];
        score.steps++;
        if (correct) score.correct++;
        feedback = Object.freeze({ scene, choice, correct, hint });
        score.answers.push(feedback);
        choice = null;
        hint = false;
        return true;
      },
      advance() {
        if (!feedback) return false;
        feedback = null;
        order = shuffle(actions, random);
        resume();
        return true;
      },
      next() {
        if (pass || feedback || current()) return false;
        pass++;
        order = shuffle(actions, random);
        resume();
        return true;
      },
      results() { return pass && !feedback && !current() ? scores : null; },
    };
  }
  globalThis.WaitdeckPractice = { actions, suggestion, begin };
})();
