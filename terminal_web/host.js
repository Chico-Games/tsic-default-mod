// host.js
//
// The one seam between the terminal page and whatever is showing it. In game
// that is the web view's bound object (window.ue.tsicterminal); on the desktop
// it is the simulator page, which installs window.TSICDesktop before this runs.
//
//   TSICHost.on(channel, fn)          messages from the host (UI.Terminal.*)
//   TSICHost.publish(channel, data)   commands to the host (UI.Cmd.Terminal.*)
//   TSICHost.readText(path)           a file of the mod, by mod-relative path
//   TSICHost.deliver(channel, data)   called BY the host to hand a message in
(function (global) {
  const listeners = {};
  const backlog = [];
  let ready = false;

  function bridge() { return global.ue && global.ue.tsicterminal; }

  const host = {
    on: function (channel, fn) { (listeners[channel] = listeners[channel] || []).push(fn); },
    deliver: function (channel, data) {
      if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = null; } }
      if (!ready) { backlog.push([channel, data]); return; }
      (listeners[channel] || []).forEach(function (fn) { fn(data); });
    },
    publish: function (channel, data) {
      if (global.TSICDesktop) { global.TSICDesktop.publish(channel, data || {}); return; }
      const b = bridge();
      if (b && b.publish) b.publish(channel, JSON.stringify(data || {}));
    },
    readText: function (path) {
      if (global.TSICDesktop) return global.TSICDesktop.readText(path);
      const b = bridge();
      if (!b || !b.readtext) return Promise.reject(new Error('no host'));
      return Promise.resolve(b.readtext(path)).then(function (text) {
        if (typeof text !== 'string' || !text) throw new Error('missing ' + path);
        return text;
      });
    },
    start: function () {
      ready = true;
      backlog.splice(0).forEach(function (item) { host.deliver(item[0], item[1]); });
      host.publish('UI.Cmd.Terminal.PageReady', {});
    },
  };

  // The shells play their sounds through window.tsic.playSound.
  global.tsic = global.tsic || {};
  global.tsic.playSound = function (key, volume) { host.publish('UI.Cmd.Terminal.Sound', { Key: key, Volume: volume }); };

  global.TSICHost = host;
})(window);
