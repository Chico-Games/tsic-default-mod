// terminal/lua-runtime.js
//
// Runs a terminal program: one Lua 5.4 engine per launch, with tsic.terminal
// mapped onto the shell's sink (print / clear / frame / input / theme / reboot /
// exit) and, for programs granted gfx.canvas, onto the views this file draws
// in the program's window (log browser, table, pixel canvas).
//
// Lua only ever sees the functions installed here, so the engine is the sandbox.
(function (global) {
  const NS = global.TSICTerminal = global.TSICTerminal || {};

  const CANVAS_W = 320, CANVAS_H = 200, MAX_SPRITE_SIDE = 128, MAX_SPRITES = 64;
  const KEY_NAMES = { ' ': 'space', Enter: 'enter', Shift: 'shift', Control: 'ctrl', Tab: 'tab',
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

  let factoryPromise = null;
  function factory() {
    if (factoryPromise) return factoryPromise;
    const raw = atob(global.TSICWasmoonWasm);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
    factoryPromise = Promise.resolve(new global.wasmoon.LuaFactory(url));
    return factoryPromise;
  }

  // A JS value as Lua source, for results that must arrive as real tables.
  function literal(value) {
    if (value === null || value === undefined) return 'nil';
    if (typeof value === 'number') return isFinite(value) ? String(value) : 'nil';
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'string') {
      let out = '"';
      for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code === 34 || code === 92) out += '\\' + value[i];
        else if (code < 32 || code === 127) out += '\\' + code;
        else out += value[i];
      }
      return out + '"';
    }
    if (Array.isArray(value)) return '{' + value.map(literal).join(',') + '}';
    if (typeof value === 'object') {
      return '{' + Object.keys(value).map(function (key) {
        return (/^\d+$/.test(key) ? '[' + key + ']' : '[' + literal(key) + ']') + '=' + literal(value[key]);
      }).join(',') + '}';
    }
    return 'nil';
  }

  // Lua tables arrive as arrays when sequential, objects otherwise.
  function listOf(value) {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== 'object') return [];
    const out = [];
    for (let i = 1; Object.prototype.hasOwnProperty.call(value, i); i++) out.push(value[i]);
    return out;
  }
  function field(object, names) {
    if (!object) return undefined;
    for (const key of Object.keys(object)) {
      const flat = key.replace(/_/g, '').toLowerCase();
      if (names.indexOf(flat) !== -1) return object[key];
    }
    return undefined;
  }

  // ── Pixel canvas: the same rules as FTerminalCanvas in the game ──
  function createCanvas() {
    const pixels = new Uint32Array(CANVAS_W * CANVAS_H);
    const sprites = new Map();
    const pack = function (rgb) { return 0xff000000 | ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff); };
    const shade = function (colour, s) {
      return 0xff000000 | ((((colour >> 16) & 0xff) * s >> 8) << 16) | ((((colour >> 8) & 0xff) * s >> 8) << 8) | ((colour & 0xff) * s >> 8);
    };
    const clamp = function (v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); };
    pixels.fill(0xff000000);
    return {
      pixels: pixels,
      clear: function (rgb) { pixels.fill(pack(rgb | 0)); },
      rect: function (x, y, w, h, rgb) {
        x = Math.trunc(x); y = Math.trunc(y); w = Math.trunc(w); h = Math.trunc(h);
        const x0 = clamp(x, 0, CANVAS_W), x1 = clamp(x + w, 0, CANVAS_W), y1 = clamp(y + h, 0, CANVAS_H);
        const colour = pack(rgb);
        for (let row = clamp(y, 0, CANVAS_H); row < y1; row++) pixels.fill(colour, row * CANVAS_W + x0, row * CANVAS_W + x1);
      },
      gradient: function (top, bottom, from, to) {
        top = Math.trunc(top); bottom = Math.trunc(bottom);
        const span = Math.max(1, bottom - top - 1), y1 = clamp(bottom, 0, CANVAS_H);
        for (let row = clamp(top, 0, CANVAS_H); row < y1; row++) {
          const a = (row - top) / span;
          const mix = function (shift) { const f = (from >> shift) & 0xff, t = (to >> shift) & 0xff; return (f + (t - f) * a) & 0xff; };
          pixels.fill(pack((mix(16) << 16) | (mix(8) << 8) | mix(0)), row * CANVAS_W, (row + 1) * CANVAS_W);
        }
      },
      define: function (name, rows, palette) {
        rows = listOf(rows);
        const height = rows.length, width = height ? String(rows[0]).length : 0;
        if (!name || !height || !width || width > MAX_SPRITE_SIDE || height > MAX_SPRITE_SIDE) return false;
        if (rows.some(function (row) { return typeof row !== 'string' || row.length !== width; })) return false;
        if (!sprites.has(name) && sprites.size >= MAX_SPRITES) return false;
        const data = new Uint32Array(width * height);
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const colour = palette ? palette[rows[y][x]] : undefined;
            data[y * width + x] = typeof colour === 'number' ? pack(colour) : 0;
          }
        }
        sprites.set(name, { w: width, h: height, data: data });
        return true;
      },
      column: function (x, w, top, bottom, name, u, s) {
        const sprite = sprites.get(name), span = bottom - top;
        if (!sprite || !(span > 0)) return;
        x = Math.trunc(x); w = Math.trunc(w);
        const x0 = clamp(x, 0, CANVAS_W), x1 = clamp(x + w, 0, CANVAS_W);
        const y0 = clamp(Math.floor(top), 0, CANVAS_H), y1 = clamp(Math.ceil(bottom), 0, CANVAS_H);
        const texX = clamp(Math.trunc(u * sprite.w), 0, sprite.w - 1);
        const s256 = clamp(Math.trunc((s === undefined ? 1 : s) * 256), 0, 256);
        for (let y = y0; y < y1; y++) {
          const texY = clamp(Math.trunc((y + 0.5 - top) / span * sprite.h), 0, sprite.h - 1);
          const texel = sprite.data[texY * sprite.w + texX];
          if (texel === 0) continue;
          pixels.fill(shade(texel, s256), y * CANVAS_W + x0, y * CANVAS_W + x1);
        }
      },
      blit: function (name, x, y, scale, s) {
        const sprite = sprites.get(name);
        if (!sprite) return;
        x = Math.trunc(x); y = Math.trunc(y);
        scale = clamp(Math.trunc(scale === undefined ? 1 : scale), 1, 16);
        const s256 = clamp(Math.trunc((s === undefined ? 1 : s) * 256), 0, 256);
        for (let sy = 0; sy < sprite.h * scale; sy++) {
          const py = y + sy;
          if (py < 0 || py >= CANVAS_H) continue;
          for (let sx = 0; sx < sprite.w * scale; sx++) {
            const px = x + sx;
            if (px < 0 || px >= CANVAS_W) continue;
            const texel = sprite.data[Math.trunc(sy / scale) * sprite.w + Math.trunc(sx / scale)];
            if (texel !== 0) pixels[py * CANVAS_W + px] = shade(texel, s256);
          }
        }
      },
    };
  }

  // ── Views a GUI program asks for with gui.set ─────────────────────
  function createViews(container, skin, emit) {
    const doc = container.ownerDocument;
    let kind = null, root = null, parts = null;

    function build(next) {
      kind = next;
      container.innerHTML = '';
      root = doc.createElement('div');
      root.className = 'tp-view tp-view--' + next + (skin === 'dark' ? ' tp-dark' : '');
      container.appendChild(root);
      parts = {};
      if (next === 'logs') {
        root.innerHTML = '<div class="tp-list"></div><div class="tp-reader"></div>';
        parts.list = root.firstChild; parts.reader = root.lastChild; parts.shown = null;
      } else if (next === 'table') {
        root.innerHTML =
          '<div class="tp-bar"><span class="tp-bar-title"></span>' +
          '<input class="tp-search" placeholder="search SKU or item…" autocomplete="off" spellcheck="false"></div>' +
          '<div class="tp-wrap"><table><thead><tr><th></th><th></th><th class="tp-num"></th><th></th></tr></thead><tbody></tbody></table></div>' +
          '<div class="tp-status"></div>';
        parts.title = root.querySelector('.tp-bar-title');
        parts.search = root.querySelector('.tp-search');
        parts.heads = root.querySelectorAll('th');
        parts.body = root.querySelector('tbody');
        parts.wrap = root.querySelector('.tp-wrap');
        parts.status = root.querySelector('.tp-status');
        parts.search.addEventListener('input', function () { emit('search', parts.search.value); });
        parts.heads.forEach(function (head, index) { head.addEventListener('click', function () { emit('sort', String(index)); }); });
      } else if (next === 'canvas') {
        root.innerHTML = '<div class="tp-screen"><canvas width="' + CANVAS_W + '" height="' + CANVAS_H + '"></canvas></div>' +
          '<div class="tp-hud"></div><div class="tp-hud tp-hud--dim"></div>';
        parts.canvas = root.querySelector('canvas');
        parts.context = parts.canvas.getContext('2d');
        parts.image = parts.context.createImageData(CANVAS_W, CANVAS_H);
        parts.hud = root.children[1]; parts.meta = root.children[2];
      } else {
        root.innerHTML = '<pre class="tp-screen tp-text"></pre><div class="tp-hud"></div><div class="tp-hud tp-hud--dim"></div>';
        parts.text = root.firstChild; parts.hud = root.children[1]; parts.meta = root.children[2];
      }
    }

    function set(model) {
      const next = String(field(model, ['gui']) || 'gui');
      if (next !== kind) build(next);
      const readerTitle = String(field(model, ['readertitle']) || ''), readerMeta = String(field(model, ['readermeta']) || '');
      if (kind === 'logs') {
        parts.list.innerHTML = '';
        listOf(field(model, ['items'])).forEach(function (item) {
          const row = doc.createElement('div');
          row.className = 'tp-item' + (field(item, ['active', 'bactive']) ? ' is-active' : '');
          const label = doc.createElement('span');
          label.className = 'tp-item-label';
          label.textContent = String(field(item, ['label']) || '');
          row.appendChild(label);
          const badge = field(item, ['badge']);
          if (badge) {
            const tag = doc.createElement('span');
            tag.className = 'tp-new';
            tag.textContent = String(badge);
            row.appendChild(tag);
          }
          row.addEventListener('click', function () { emit('select', String(field(item, ['key']) || '')); });
          parts.list.appendChild(row);
        });
        const lines = listOf(field(model, ['readerlines'])).map(function (line) {
          return typeof line === 'string' ? line : String(field(line, ['text']) || '');
        });
        const shown = readerTitle + '\n' + readerMeta + '\n' + lines.join('\n');
        if (shown !== parts.shown) {
          parts.shown = shown;
          parts.reader.innerHTML = '';
          const title = doc.createElement('h2'); title.textContent = readerTitle; parts.reader.appendChild(title);
          const meta = doc.createElement('div'); meta.className = 'tp-meta'; meta.textContent = readerMeta; parts.reader.appendChild(meta);
          lines.forEach(function (line) {
            const row = doc.createElement('div'); row.className = 'tp-line'; row.textContent = line || ' '; parts.reader.appendChild(row);
          });
          parts.reader.scrollTop = 0;
        }
        return;
      }
      if (kind === 'table') {
        parts.title.textContent = String(field(model, ['title']) || '');
        const search = String(field(model, ['search']) || '');
        if (doc.activeElement !== parts.search && parts.search.value !== search) parts.search.value = search;
        parts.heads.forEach(function (head, index) {
          const text = String(field(model, ['h' + index]) || '');
          const sorted = / [\^v]$/.test(text);
          head.textContent = sorted ? text.slice(0, -2) : text;
          if (sorted) {
            const arrow = doc.createElement('span');
            arrow.className = 'tp-arrow';
            arrow.textContent = text.slice(-1) === '^' ? '▲' : '▼';
            head.appendChild(arrow);
          }
        });
        const keep = parts.wrap.scrollTop;
        parts.body.innerHTML = '';
        listOf(field(model, ['rows'])).forEach(function (row) {
          const tr = doc.createElement('tr');
          ['c0', 'c1', 'c2', 'c3'].forEach(function (name, index) {
            const td = doc.createElement('td');
            let text = String(field(row, [name]) || '');
            if (index === 0) td.className = 'tp-sku';
            if (index === 2) {
              td.className = 'tp-num' + (field(row, ['bump', 'bbump']) ? ' is-bump' : '');
              if (text.indexOf('^ ') === 0) {
                text = text.slice(2);
                const up = doc.createElement('span'); up.className = 'tp-up'; up.textContent = '▲'; td.appendChild(up);
              }
            }
            td.appendChild(doc.createTextNode(text));
            tr.appendChild(td);
          });
          parts.body.appendChild(tr);
        });
        parts.wrap.scrollTop = keep;
        parts.status.textContent = String(field(model, ['status']) || '');
        return;
      }
      if (kind !== 'canvas') parts.text.textContent = String(field(model, ['status']) || '');
      parts.hud.textContent = readerTitle;
      parts.meta.textContent = readerMeta;
    }

    function present(pixels) {
      if (kind !== 'canvas') build('canvas');
      new Uint32Array(parts.image.data.buffer).set(pixels);
      parts.context.putImageData(parts.image, 0, 0);
    }

    return { set: set, present: present };
  }

  const LUA_BOOT = [
    'local H = __tsic_host __tsic_host = nil',
    'local raw_load, threads, ticks, handlers = load, {}, {}, {}',
    'local function value(source) if source == nil then return nil end return raw_load("return " .. source)() end',
    'local function checked(name) local fn = H[name] return function(...) local r = fn(...) local e = H.take_error() if e then return nil, e end return r end end',
    'local term = {}',
    'for _, name in ipairs({ "print", "clear", "frame", "exit", "reboot", "theme", "tier", "skin" }) do term[name] = checked(name) end',
    'term.clock = H.clock',
    'term.caps = function() return value(H.caps()) end',
    'term.readLine = function(prompt, timeout) local e = H.read_line(prompt, timeout, coroutine.isyieldable()) if e then return nil, e end return coroutine.yield() end',
    'term.sleep = function(ms) local e = H.sleep(ms, coroutine.isyieldable()) if e then return nil, e end return coroutine.yield() end',
    'term.every = function(ms, fn) if type(fn) ~= "function" then error("function expected") end ticks[#ticks + 1] = fn local e = H.every(ms, #ticks) if e then return nil, e end return true end',
    'term.storage = { get = function(key) local source = H.storage_get(key) local e = H.take_error() if e then return nil, e end return value(source) end, set = checked("storage_set") }',
    'term.gui = { set = checked("gui_set"), on = function(event, fn) if type(fn) ~= "function" then error("function expected") end handlers[tostring(event)] = fn local e = H.gui_on() if e then return nil, e end return true end }',
    'term.world = { read = function(key) return value(H.world("world.read")) end, mutate = function(op, args) return value(H.world("world.mutate")) end }',
    'term.keys = { capture = checked("keys_capture"), down = H.keys_down }',
    'term.gfx = { size = function() return ' + CANVAS_W + ', ' + CANVAS_H + ' end, clear = H.gfx_clear, rect = H.gfx_rect, gradient = H.gfx_gradient, define = H.gfx_define, column = H.gfx_column, blit = H.gfx_blit, present = H.gfx_present }',
    'tsic = { terminal = term }',
    'dofile, loadfile, load, require, package, io, os, debug = nil, nil, nil, nil, nil, nil, nil, nil',
    'string.dump = nil',
    'function __tsic_start(code, name) local fn, err = raw_load(code, name, "t") if not fn then return tostring(err) end threads[1] = coroutine.create(fn) return 0 end',
    'function __tsic_resume(...) local ok, err = coroutine.resume(threads[1], ...) if not ok then return tostring(err) end if coroutine.status(threads[1]) == "suspended" then return 1 end return 0 end',
    'function __tsic_tick(index) local ok, err = pcall(ticks[index]) if not ok then return tostring(err) end return 0 end',
    'function __tsic_event(name, arg) local fn = handlers[name] if not fn then return 0 end local ok, err = pcall(fn, arg) if not ok then return tostring(err) end return 0 end',
  ].join('\n');

  // opts: program, entrySrc, chunkName, granted, tier, storage (Map), sink, onError
  function launch(opts) {
    const sink = opts.sink, program = opts.program, granted = opts.granted || [];
    const gui = granted.indexOf('gfx.canvas') !== -1 && !!sink.container;
    const skin = opts.tier >= 3 ? 'dark' : 'retro';
    const notInProgram = 'not inside a terminal program';
    let engine = null, killed = false, lastError, resume = null, tick = null, event = null;
    let waitTimer = null, capturing = false, views = null, canvas = null;
    const intervals = [], held = new Set();

    function fail(where, message) { lastError = 'tsic.terminal.' + where + ': ' + message; }
    function live(where) { if (killed) { fail(where, notInProgram); return false; } return true; }
    function allowed(where, cap) {
      if (!live(where)) return false;
      if (granted.indexOf(cap) === -1) { fail(where, NS.ERR.CAP_DENIED); return false; }
      return true;
    }
    function text(value) {
      if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(value);
      return value === undefined || value === null ? '' : String(value);
    }
    function report(message) {
      if (global.console) console.warn("Terminal: program '" + program.id + "' failed: " + message);
      if (opts.onError) opts.onError(String(message));
    }
    function finish(status) {
      if (killed) return;
      if (typeof status === 'string') {
        report(status);
        sink.print('ERROR: ' + NS.ERR.ENTRY_FAILED);
        if (gui) { kill(); return; }
        exit();
        return;
      }
      if (status === 0 && !gui && !intervals.length) exit();
    }
    function resumeWith(value) { if (!killed && resume) finish(value === undefined ? resume() : resume(value)); }
    function exit() { if (killed) return; kill(); if (sink.endProgram) sink.endProgram(); }

    function onKeyDown(ev) {
      if (ev.key === 'Escape') { held.clear(); return; }
      const name = KEY_NAMES[ev.key] || (ev.key.length === 1 ? ev.key.toLowerCase() : null);
      if (name) held.add(name);
      ev.preventDefault(); ev.stopPropagation();
    }
    function onKeyUp(ev) {
      const name = KEY_NAMES[ev.key] || (ev.key.length === 1 ? ev.key.toLowerCase() : null);
      if (name) held.delete(name);
      ev.stopPropagation();
    }
    function onBlur() { held.clear(); }
    function setCapture(on) {
      if (on === capturing) return;
      capturing = on;
      held.clear();
      const method = on ? 'addEventListener' : 'removeEventListener';
      global[method]('keydown', onKeyDown, true);
      global[method]('keyup', onKeyUp, true);
      global[method]('blur', onBlur);
    }

    function kill() {
      if (killed) return;
      killed = true;
      setCapture(false);
      if (waitTimer) clearTimeout(waitTimer);
      intervals.forEach(clearInterval);
      const closing = engine;
      engine = null;
      // Closing from inside a Lua call would free the state under it.
      if (closing) setTimeout(function () { try { closing.global.close(); } catch (e) {} }, 0);
    }

    const host = {
      take_error: function () { const e = lastError; lastError = undefined; return e; },
      print: function (value, options) {
        if (!live('print')) return undefined;
        let o = null;
        if (options && typeof options === 'object') {
          o = {};
          if (typeof options.charDelay === 'number') o.charDelay = options.charDelay;
          if (typeof options.jitter === 'number') o.jitter = options.jitter;
          if (typeof options.charsPerTick === 'number') o.charsPerTick = options.charsPerTick;
        }
        sink.print(text(value), o);
        return true;
      },
      clear: function () { if (!live('clear')) return undefined; if (sink.clear) sink.clear(); return true; },
      frame: function (value) { if (!live('frame')) return undefined; if (sink.frame) sink.frame(text(value)); return true; },
      exit: function () { if (!live('exit')) return undefined; setTimeout(exit, 0); return true; },
      reboot: function () {
        if (!live('reboot')) return undefined;
        setTimeout(function () { if (killed) return; kill(); if (sink.reboot) sink.reboot(); }, 0);
        return true;
      },
      theme: function (name) { if (!live('theme')) return undefined; if (sink.setTheme) sink.setTheme(name === 'red' ? 'red' : null); return true; },
      tier: function () { return live('tier') ? opts.tier : undefined; },
      skin: function () { return live('skin') ? skin : undefined; },
      clock: function () { return Date.now() / 1000; },
      caps: function () { return literal(granted); },
      read_line: function (prompt, timeout, yieldable) {
        if (!allowed('readLine', 'term.input')) return host.take_error();
        if (!yieldable) return "tsic.terminal.readLine: only the program's main flow can wait for input";
        let settled = false;
        const settle = function (value) { if (settled) return; settled = true; if (waitTimer) { clearTimeout(waitTimer); waitTimer = null; } resumeWith(value); };
        sink.requestInput(text(prompt)).then(function (line) { settle(String(line)); });
        if (typeof timeout === 'number' && timeout > 0) waitTimer = setTimeout(function () { settle(undefined); }, timeout);
        return undefined;
      },
      sleep: function (ms, yieldable) {
        if (!live('sleep')) return host.take_error();
        if (!yieldable) return "tsic.terminal.sleep: only the program's main flow can sleep";
        waitTimer = setTimeout(function () { waitTimer = null; resumeWith(undefined); }, Math.max(1, Number(ms) || 0));
        return undefined;
      },
      every: function (ms, index) {
        if (!live('every')) return host.take_error();
        intervals.push(setInterval(function () {
          if (killed || !tick) return;
          const status = tick(index);
          if (typeof status === 'string') report(status);
        }, Math.max(16, Number(ms) || 0)));
        return undefined;
      },
      storage_get: function (key) {
        if (!allowed('storage.get', 'storage.local')) return undefined;
        const found = opts.storage.get(program.id + '/' + text(key));
        return found === undefined ? undefined : found;
      },
      storage_set: function (key, value) {
        if (!allowed('storage.set', 'storage.local')) return undefined;
        opts.storage.set(program.id + '/' + text(key), literal(value));
        return true;
      },
      gui_set: function (model) {
        if (!allowed('gui.set', 'gfx.canvas')) return undefined;
        if (!gui || !model || typeof model !== 'object') return true;
        if (!views) views = createViews(sink.container, skin, function (name, arg) {
          if (killed || !event) return;
          const status = event(name, arg);
          if (typeof status === 'string') report(status);
        });
        const title = field(model, ['title']);
        if (title && sink.setTitle) sink.setTitle(String(title));
        views.set(model);
        return true;
      },
      gui_on: function () { return live('gui.on') ? undefined : host.take_error(); },
      world: function (cap) { return literal({ error: granted.indexOf(cap) !== -1 ? NS.ERR.NOT_IMPLEMENTED : NS.ERR.CAP_DENIED }); },
      keys_capture: function (on) { if (!allowed('keys.capture', 'input.keys')) return undefined; setCapture(!!on); return true; },
      keys_down: function (name) { return capturing && held.has(String(name).toLowerCase()); },
    };
    ['clear', 'rect', 'gradient', 'define', 'column', 'blit'].forEach(function (name) {
      host['gfx_' + name] = function (a, b, c, d, e, f, g) {
        if (killed || !gui) return undefined;
        if (!canvas) canvas = createCanvas();
        return canvas[name](a, b, c, d, e, f, g);
      };
    });
    host.gfx_present = function () {
      if (killed || !gui || !canvas) return undefined;
      if (!views) views = createViews(sink.container, skin, function () {});
      views.present(canvas.pixels);
      return undefined;
    };
    if (granted.indexOf('gfx.canvas') === -1) {
      ['clear', 'rect', 'gradient', 'define', 'column', 'blit', 'present'].forEach(function (name) { host['gfx_' + name] = function () { return undefined; }; });
    }

    factory().then(function (f) { return f.createEngine(); }).then(function (created) {
      if (killed) { created.global.close(); return; }
      engine = created;
      engine.global.set('__tsic_host', host);
      return engine.doString(LUA_BOOT).then(function () {
        const start = engine.global.get('__tsic_start');
        resume = engine.global.get('__tsic_resume');
        tick = engine.global.get('__tsic_tick');
        event = engine.global.get('__tsic_event');
        const loaded = start(opts.entrySrc, opts.chunkName || ('@' + program.id));
        if (typeof loaded === 'string') { finish(loaded); return; }
        resumeWith(undefined);
      });
    }).catch(function (error) { finish(String(error && error.message || error)); });

    if (sink.onClose) sink.onClose(kill);
    return { kill: kill };
  }

  NS.runtime = { launch: launch, literal: literal, createCanvas: createCanvas, CANVAS_W: CANVAS_W, CANVAS_H: CANVAS_H };
})(window);
