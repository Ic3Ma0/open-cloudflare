(() => {
  const nativeToString = Function.prototype.toString;
  const fakeFns = new WeakSet();
  const mark = (fn) => { try { fakeFns.add(fn); } catch (e) {} return fn; };
  const fakeToString = mark(function () {
    if (fakeFns.has(this)) {
      const n = this.name ? ' ' + this.name : ' ';
      return 'function' + n + '() { [native code] }';
    }
    return nativeToString.call(this);
  });
  try { Object.defineProperty(fakeToString, 'name', { value: 'toString', configurable: true }); } catch (e) {}
  try { Object.defineProperty(Function.prototype, 'toString', { value: fakeToString, writable: true, configurable: true }); } catch (e) {}

  const nameFn = (fn, name) => { try { Object.defineProperty(fn, 'name', { value: name, configurable: true }); } catch (e) {} return mark(fn); };
  const defineGetter = (obj, key, name, getter, enumerable) => {
    try { Object.defineProperty(obj, key, { get: nameFn(getter, name), configurable: true, enumerable: !!enumerable }); return true; } catch (e) { return false; }
  };
  const inIframe = window.top !== window;

  const pluginProto = Object.getPrototypeOf(navigator.plugins);
  const mimeProto = Object.getPrototypeOf(navigator.mimeTypes);
  const PluginCtor = typeof Plugin === 'function' ? Plugin : null;
  const MimeCtor = typeof MimeType === 'function' ? MimeType : null;
  const pluginMeta = new WeakMap();
  const mimeMeta = new WeakMap();
  const pluginNames = ['PDF Viewer', 'Chrome PDF Viewer', 'Chromium PDF Viewer', 'Microsoft Edge PDF Viewer', 'WebKit built-in PDF'];
  const mimeDefs = [
    { type: 'application/pdf', suffixes: 'pdf' },
    { type: 'text/pdf', suffixes: 'pdf' }
  ];

  const plugins = pluginNames.map((name) => {
    const p = PluginCtor ? Object.create(PluginCtor.prototype) : Object.create(Object.prototype);
    pluginMeta.set(p, { name, filename: 'internal-pdf-viewer', description: 'Portable Document Format', length: mimeDefs.length });
    return p;
  });
  const mimeTypes = mimeDefs.map((d) => {
    const m = MimeCtor ? Object.create(MimeCtor.prototype) : Object.create(Object.prototype);
    mimeMeta.set(m, { type: d.type, suffixes: d.suffixes, description: 'Portable Document Format', enabledPlugin: plugins[0] });
    return m;
  });

  let pluginProtoOk = true;
  const protoGetter = (ctor, key) => {
    if (!ctor) return false;
    try {
      Object.defineProperty(ctor.prototype, key, {
        get: nameFn(function () {
          const meta = ctor === PluginCtor ? pluginMeta.get(this) : mimeMeta.get(this);
          return meta ? meta[key] : undefined;
        }, 'get ' + key),
        configurable: true,
        enumerable: false
      });
      return true;
    } catch (e) { return false; }
  };
  if (PluginCtor) for (const k of ['name', 'filename', 'description']) pluginProtoOk = protoGetter(PluginCtor, k) && pluginProtoOk;
  if (MimeCtor) for (const k of ['type', 'suffixes', 'description', 'enabledPlugin']) protoGetter(MimeCtor, k);

  for (const p of plugins) {
    for (let i = 0; i < mimeTypes.length; i++) Object.defineProperty(p, i, { value: mimeTypes[i], enumerable: true, configurable: true });
    Object.defineProperty(p, 'length', { value: mimeDefs.length, enumerable: false, configurable: true });
    if (!pluginProtoOk) {
      const meta = pluginMeta.get(p);
      for (const k of ['name', 'filename', 'description']) Object.defineProperty(p, k, { value: meta[k], enumerable: false, configurable: true });
    }
  }

  const pluginArray = Object.create(pluginProto);
  for (let i = 0; i < plugins.length; i++) Object.defineProperty(pluginArray, i, { value: plugins[i], enumerable: true, configurable: true });
  Object.defineProperty(pluginArray, 'length', { value: plugins.length, enumerable: false, configurable: true });

  const mimeArray = Object.create(mimeProto);
  for (let i = 0; i < mimeTypes.length; i++) Object.defineProperty(mimeArray, i, { value: mimeTypes[i], enumerable: true, configurable: true });
  Object.defineProperty(mimeArray, 'length', { value: mimeTypes.length, enumerable: false, configurable: true });

  defineGetter(Navigator.prototype, 'plugins', 'get plugins', function () { return pluginArray; });
  defineGetter(Navigator.prototype, 'mimeTypes', 'get mimeTypes', function () { return mimeArray; });
  defineGetter(Navigator.prototype, 'pdfViewerEnabled', 'get pdfViewerEnabled', function () { return true; });
  defineGetter(Navigator.prototype, 'webdriver', 'get webdriver', function () { return false; }, true);

  const timing = performance.timing || {};
  const navStart = timing.navigationStart || Date.now();
  const loadEnd = timing.loadEventEnd || (navStart + 1000);
  const app = {
    isInstalled: false,
    getDetails: nameFn(function () { return {}; }, 'getDetails'),
    getIsInstalled: nameFn(function () { return false; }, 'getIsInstalled'),
    installState: nameFn(function () { return 'disabled'; }, 'installState'),
    runningState: nameFn(function () { return 'cannot_run'; }, 'runningState'),
    InstallState: { DISABLED: 'disabled' },
    RunningState: { CANNOT_RUN: 'cannot_run' }
  };
  const chromeObj = {
    loadTimes: nameFn(function () {
      return {
        requestTime: navStart / 1000,
        startLoadTime: navStart / 1000,
        commitLoadTime: (timing.responseStart || navStart) / 1000,
        finishDocumentLoadTime: (timing.domContentLoadedEventEnd || loadEnd) / 1000,
        finishLoadTime: loadEnd / 1000,
        firstPaintTime: (timing.responseEnd || navStart) / 1000,
        firstPaintAfterLoadTime: 0,
        navigationType: 'Other',
        wasFetchedViaSpdy: true,
        wasNpnNegotiated: true,
        npnNegotiatedProtocol: 'h2',
        wasAlternateProtocolAvailable: false,
        connectionInfo: 'h2'
      };
    }, ''),
    csi: nameFn(function () {
      return { startE: Math.round(performance.timeOrigin || navStart), onloadT: Math.round(loadEnd), pageT: performance.now(), tran: 15 };
    }, ''),
    app
  };
  try { Object.defineProperty(window, 'chrome', { value: chromeObj, writable: true, configurable: true, enumerable: true }); } catch (e) {}

  if (!inIframe && typeof Notification === 'function') {
    defineGetter(Notification, 'permission', 'get permission', function () { return 'denied'; }, true);
  }

  if (inIframe && typeof Permissions === 'function' && Permissions.prototype.query) {
    const origQuery = Permissions.prototype.query;
    const query = nameFn(function (desc) {
      if (desc && desc.name === 'notifications') return Promise.resolve({ state: 'denied', onchange: null });
      return origQuery.call(this, desc);
    }, 'query');
    try { Object.defineProperty(Permissions.prototype, 'query', { value: query, writable: true, configurable: true }); } catch (e) {}
  }

  if (inIframe && typeof Screen === 'function') {
    for (const [k, v] of [['width', 800], ['height', 600], ['availWidth', 800], ['availHeight', 600]]) {
      defineGetter(Screen.prototype, k, 'get ' + k, function () { return v; });
    }
  }
  defineGetter(window, 'outerWidth', 'get outerWidth', function () { return 1280; }, true);
  defineGetter(window, 'outerHeight', 'get outerHeight', function () { return 900; }, true);
  defineGetter(window, 'screenX', 'get screenX', function () { return 22; }, true);
  defineGetter(window, 'screenY', 'get screenY', function () { return 22; }, true);

  if (typeof NetworkInformation === 'function') {
    defineGetter(NetworkInformation.prototype, 'rtt', 'get rtt', function () { return 100; }, true);
    defineGetter(NetworkInformation.prototype, 'downlink', 'get downlink', function () { return 1.45; }, true);
  }
})();