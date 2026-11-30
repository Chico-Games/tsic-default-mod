// terminal/screen.js
//
// The Terminal screen: listens for Open / Catalog / UnlockedList / Badges from
// the host, keeps the catalog and unlock state, picks the shell for the tier and
// starts programs through the Lua runtime. The shell owns the chrome; this file
// owns the wiring.
(function () {
  const T = window.TSICTerminal;
  const host = window.TSICHost;

  function mount(root) {
    const state = { tier: 1, programs: [], unlockedIds: [], badges: {}, storage: new Map(), shell: null, running: new Set() };

    function snapshot() {
      return T.catalog.listForTerminal({ programs: state.programs, unlockedIds: state.unlockedIds, tier: state.tier, badges: state.badges });
    }
    function refreshShellList() { if (state.shell && !state.installing) state.shell.onPrograms(snapshot()); }

    // A disk went in while the terminal is on: the shell plays its arrival, then the list updates.
    function install(addedIds) {
      const shell = state.shell;
      const programs = state.programs.filter(function (p) { return addedIds.indexOf(p.id) !== -1 && !p.hidden; });
      if (!shell || !shell.onInstall || !programs.length || state.installing) { refreshShellList(); return; }
      state.installing = true;
      let finished = false;
      const done = function () {
        if (finished) return;
        finished = true;
        state.installing = false;
        if (state.shell === shell) refreshShellList();
      };
      shell.onInstall(programs, done);
      setTimeout(done, 8000);
    }

    // Opening a flagged program clears its NEW badge here at once and tells the
    // host, which owns it between sessions.
    function markSeen(programId) {
      if (!state.badges[programId]) return;
      delete state.badges[programId];
      host.publish(T.CHANNELS.MarkSeen, { ProgramId: programId });
      refreshShellList();
    }

    function killAll() {
      state.running.forEach(function (handle) { try { handle.kill(); } catch (e) {} });
      state.running.clear();
    }

    // Single-surface shells (the tier-1 CRT) send a program's I/O to their one
    // screen. Windowed shells hand run() a sink per window instead.
    function shellSink() {
      const s = state.shell || {};
      return {
        container: null,
        print: function (t, o) { if (s.printToProgram) s.printToProgram(t, o); },
        clear: function () { if (s.clearScreen) s.clearScreen(); },
        frame: function (t) { if (s.frameScreen) s.frameScreen(t); },
        requestInput: function (p) { return s.beginProgramInput ? s.beginProgramInput(p) : Promise.resolve(''); },
        setTheme: function (n) { if (s.setTheme) s.setTheme(n); },
        reboot: function () { if (s.reboot) s.reboot(); },
        endProgram: function () { if (s.endProgram) s.endProgram(); },
      };
    }

    function run(programId, opts) {
      opts = opts || {};
      const res = T.catalog.resolveLaunch(programId, { programs: state.programs, unlockedIds: state.unlockedIds, tier: state.tier });
      if (!res.ok) return Promise.resolve(res);
      const program = res.program;
      markSeen(program.id);
      return host.readText(program.entry)
        .then(function (entrySrc) {
          const sink = opts.sink || shellSink();
          if (!opts.sink) killAll();
          let handle = null;
          const inner = Object.assign({}, sink, {
            endProgram: function () { state.running.delete(handle); if (sink.endProgram) sink.endProgram(); },
            reboot: function () { state.running.delete(handle); if (sink.reboot) sink.reboot(); },
          });
          handle = T.runtime.launch({
            program: program,
            entrySrc: entrySrc,
            chunkName: '@' + program.entry,
            granted: T.grantedCaps(state.tier, program.capabilities),
            tier: state.tier,
            storage: state.storage,
            sink: inner,
            onError: function (message) { host.publish('UI.Cmd.Terminal.ScriptError', { ProgramId: program.id, Message: message }); },
          });
          state.running.add(handle);
          return { ok: true };
        })
        .catch(function () { return { ok: false, code: T.ERR.ENTRY_FAILED, info: { id: program.id } }; });
    }

    function buildShell(tier, autoRun) {
      killAll();
      if (state.shell) { state.shell.destroy(); state.shell = null; }
      state.installing = false;
      state.opened = true;
      state.tier = tier;
      const factory = T.shells['tier' + tier] || T.shells.tier1;
      state.shell = factory.create(root, {
        tier: tier,
        run: run,
        close: function () { host.publish(T.CHANNELS.Close); },
        publish: function (channel, payload) { host.publish(channel, payload); },
        autoRun: autoRun || null,
      });
      refreshShellList();
    }

    host.on(T.CHANNELS.Catalog, function (p) {
      state.programs = ((p && p.Programs) || []).map(T.catalog.parseManifest).filter(Boolean);
      refreshShellList();
    });
    host.on(T.CHANNELS.UnlockedList, function (p) {
      const before = state.unlockedIds;
      state.unlockedIds = (p && p.ProgramIds) || [];
      const added = state.unlockedIds.filter(function (id) { return before.indexOf(id) === -1; });
      if (state.opened && added.length) { install(added); return; }
      refreshShellList();
    });
    host.on(T.CHANNELS.DiskList, function (p) {
      if (p && p.Count > 0) return;
      if (state.shell && state.shell.announce) state.shell.announce(['DRIVE A: NO NEW FLOPPY DISKS TO LOAD.']);
    });
    host.on(T.CHANNELS.Badges, function (p) {
      state.badges = (p && p.Badges) || {};
      refreshShellList();
    });
    // Every Open boots the terminal afresh: the player walked up to it again.
    // Arrivals are programs installed since this terminal was last used: they are held back until the
    // shell is up, then installed in front of the player.
    host.on(T.CHANNELS.Open, function (p) {
      const full = state.unlockedIds;
      const arrivals = ((p && p.Arrivals) || []).filter(function (id) { return full.indexOf(id) !== -1; });
      state.unlockedIds = full.filter(function (id) { return arrivals.indexOf(id) === -1; });
      document.documentElement.classList.toggle('tsic-on-glass', !!(p && p.Glass));
      buildShell(Math.max(1, Math.min(3, (p && p.Tier) || 1)), (p && p.AutoRun) || null);
      if (!arrivals.length) return;
      const shell = state.shell;
      const booted = shell.whenBooted && shell.whenBooted.then ? shell.whenBooted : Promise.resolve();
      booted.then(function () {
        setTimeout(function () {
          if (state.shell !== shell) return;
          state.unlockedIds = full;
          arrivals.forEach(function (id) { state.badges[id] = 'NEW'; });
          install(arrivals);
        }, 700);
      });
    });
    host.on('UI.Terminal.Shutdown', function () {
      state.opened = false;
      state.installing = false;
      killAll();
      if (state.shell) { state.shell.destroy(); state.shell = null; }
    });

    // Escape leaves the terminal whatever has the keyboard, as it does in game.
    window.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' || !state.shell) return;
      ev.preventDefault();
      host.publish(T.CHANNELS.Close);
    }, true);
  }

  T.mountScreen = mount;
})();
