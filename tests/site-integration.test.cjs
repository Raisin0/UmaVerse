const http = require("node:http");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const siteRoot = path.join(root, "site");
const appSource = fs.readFileSync(path.join(siteRoot, "js", "app.js"), "utf8");
const configSource = fs.readFileSync(path.join(siteRoot, "js", "config.js"), "utf8");
const settingsSource = fs.readFileSync(path.join(siteRoot, "js", "settings.js"), "utf8");
const dataRoot = path.join(siteRoot, "data");
const umapyoiRoot = path.join(dataRoot, "umapyoi");
const archive = JSON.parse(fs.readFileSync(path.join(dataRoot, "gacha_animation.json"), "utf8"));
const characterData = JSON.parse(
  fs.readFileSync(path.join(umapyoiRoot, "characters.json"), "utf8")
);
const outfitData = JSON.parse(
  fs.readFileSync(path.join(umapyoiRoot, "outfits.json"), "utf8")
);
const siteAssets = JSON.parse(fs.readFileSync(path.join(siteRoot, "config", "assets.json"), "utf8"));
const siteTheme = JSON.parse(fs.readFileSync(path.join(siteRoot, "config", "theme.json"), "utf8"));
const indexMarkup = fs.readFileSync(path.join(siteRoot, "index.html"), "utf8");
const styleSheet = fs.readFileSync(path.join(siteRoot, "css", "style.css"), "utf8");

class FakeClassList {
  constructor(element) {
    this.element = element;
  }

  toggle(name, force) {
    const classes = new Set(this.element.className.split(/\s+/).filter(Boolean));
    const enabled = force === undefined ? !classes.has(name) : force;
    if (enabled) {
      classes.add(name);
    } else {
      classes.delete(name);
    }
    this.element.className = [...classes].join(" ");
    return enabled;
  }

  add(name) {
    this.toggle(name, true);
  }

  remove(name) {
    this.toggle(name, false);
  }

  contains(name) {
    return this.element.className.split(/\s+/).includes(name);
  }
}

class FakeElement {
  constructor(tagName = "div") {
    this.tagName = tagName;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.listeners = new Map();
    this.className = "";
    this.classList = new FakeClassList(this);
    this.textContent = "";
    this.value = "";
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.parentElement = null;
    this.style = {
      values: new Map(),
      setProperty(name, value) {
        this.values.set(name, String(value));
      },
      getPropertyValue(name) {
        return this.values.get(name) || "";
      },
    };
  }

  addEventListener(type, callback) {
    const callbacks = this.listeners.get(type) || [];
    callbacks.push(callback);
    this.listeners.set(type, callbacks);
  }

  dispatch(type, event = {}) {
    const dispatchedEvent = {
      target: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      ...event,
    };
    for (const callback of this.listeners.get(type) || []) {
      callback(dispatchedEvent);
    }
    if (type === "cancel" && this.open && !dispatchedEvent.defaultPrevented) {
      this.close();
    }
    return dispatchedEvent;
  }

  append(...elements) {
    for (const element of elements) {
      element.parentElement = this;
      this.children.push(element);
    }
  }

  replaceChildren(...elements) {
    this.children = [];
    this.append(...elements);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  removeAttribute(name) {
    if (name === "src") {
      delete this.src;
    }
    delete this.attributes[name];
  }

  querySelectorAll(selector) {
    const className = selector.startsWith(".") ? selector.slice(1) : null;
    const found = [];
    const visit = (element) => {
      for (const child of element.children) {
        if (className && child.className.split(/\s+/).includes(className)) {
          found.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return found;
  }

  showModal() {
    this.open = true;
  }

  close() {
    if (this.open) {
      this.open = false;
      this.dispatch("close");
    }
  }

  focus() {}
  scrollIntoView() {}
}

function createApp({
  includeMetadata = true,
  reducedMotion = true,
  effectiveMotionOff = false,
  motionIntensity = "normal",
  characterRecords = characterData,
  catalog = archive,
} = {}) {
  const selectors = [
    "#character-grid",
    "#roster-count",
    "#roster-status",
    "#surprise-button",
    "#archive-selection",
    "#close-archive-selection",
    "#character-search",
    "#character-slot-trigger",
    "#slot-action-label",
    "#selection-index",
    "#selection-title",
    "#selected-outfit",
    "#roulette-empty-image",
    "#featured-image",
    "#empty-state-caption",
    "#outfit-count",
    "#outfit-options",
    "#character-details",
    "#video-frame",
    "#video-placeholder",
    "#settings-modal",
    "#settings-nav",
    "#close-settings",
    "#ui-animations-toggle",
    "#animation-intensity",
    "#reduced-motion-mode",
    "#settings-status",
  ];
  const elements = new Map(selectors.map((selector) => [selector, new FakeElement()]));
  elements.get("#roulette-empty-image").dataset.asset = "selection.rouletteStart";
  elements.get("#roulette-empty-image").src = siteAssets.selection.rouletteStart;
  elements.get("#featured-image").dataset.asset = "characters.placeholder";
  elements.get("#featured-image").src = siteAssets.characters.placeholder;
  elements.get("#empty-state-caption").textContent = "SELECT A TRAINEE !!";
  const playerCalls = [];
  const requests = [];
  const warnings = [];
  let windowTimeoutCalls = 0;
  const preferenceValues = new Map();
  if (effectiveMotionOff || motionIntensity !== "normal") {
    preferenceValues.set("umaverse.preferences", JSON.stringify({
      animationsEnabled: !effectiveMotionOff,
      intensity: motionIntensity,
      reducedMotion: "system",
    }));
  }
  const document = {
    head: new FakeElement("head"),
    documentElement: { dataset: { effectiveUiMotion: effectiveMotionOff ? "off" : "on" } },
    querySelector(selector) {
      return elements.get(selector);
    },
    createElement(tagName) {
      return new FakeElement(tagName);
    },
  };
  const window = {
    location: { origin: "http://localhost" },
    localStorage: {
      getItem(key) { return preferenceValues.get(key) ?? null; },
      setItem(key, value) { preferenceValues.set(key, value); },
    },
    siteConfigReady: Promise.resolve(),
    siteConfig: {
      getAsset(name) {
        return name.split(".").reduce((value, key) => value?.[key], siteAssets) || null;
      },
    },
    matchMedia() {
      return { matches: reducedMotion };
    },
    setTimeout(callback) {
      windowTimeoutCalls += 1;
      callback();
      return 1;
    },
    YT: {
      Player: function Player(hostId, options) {
        playerCalls.push({ hostId, videoId: options.videoId });
        this.destroy = () => {};
        options.events.onReady({ target: this });
      },
    },
  };
  const files = {
    "data/gacha_animation.json": catalog,
    "data/umapyoi/characters.json": characterData,
    "data/umapyoi/outfits.json": outfitData,
  };
  const context = {
    document,
    window,
    console: {
      warn(...args) {
        warnings.push(args);
      },
      error: console.error,
      log: console.log,
    },
    fetch: async (url) => {
      requests.push(url);
      if (!includeMetadata && url !== "data/gacha_animation.json") {
        return { ok: false, status: 404, json: async () => null };
      }
      if (!(url in files)) {
        return { ok: false, status: 404, json: async () => null };
      }
      const payload = url === "data/umapyoi/characters.json"
        ? characterRecords
        : files[url];
      return { ok: true, status: 200, json: async () => payload };
    },
    URL,
    Math: Object.assign(Object.create(Math), { random: () => 0 }),
    setTimeout,
  };

  vm.runInNewContext(settingsSource, context, { filename: "js/settings.js" });
  const probe = `
    window.__umaArchiveTest = () => ({ characters, catalogRecords });
  `;
  const instrumented = appSource.replace(
    "window.siteConfigReady.then(loadRoster);",
    `${probe}\nwindow.siteConfigReady.then(loadRoster);`
  );
  assert.notEqual(instrumented, appSource, "test hook insertion point should exist");
  vm.runInNewContext(instrumented, context, { filename: "js/app.js" });

  return {
    elements,
    playerCalls,
    requests,
    warnings,
    window,
    get windowTimeoutCalls() { return windowTimeoutCalls; },
  };
}

function createSettingsHarness({
  values = new Map(),
  osReducedMotion = false,
  hash = "#library",
  storageThrows = false,
} = {}) {
  const selectors = [
    "#ui-animations-toggle",
    "#animation-intensity",
    "#reduced-motion-mode",
    "#settings-modal",
    "#library-nav",
    "#settings-nav",
    "#close-settings",
    "#settings-status",
    "#settings-panel",
    "#selection-title",
  ];
  const elements = new Map(selectors.map((selector) => [selector, new FakeElement()]));
  const windowListeners = new Map();
  const mediaListeners = new Map();
  const location = { hash };
  const mediaQuery = {
    get matches() { return osReducedMotion; },
    addEventListener(type, callback) {
      mediaListeners.set(type, callback);
    },
  };
  const window = {
    location,
    localStorage: {
      getItem(key) {
        if (storageThrows) throw new Error("Storage unavailable");
        return values.get(key) ?? null;
      },
      setItem(key, value) {
        if (storageThrows) throw new Error("Storage unavailable");
        values.set(key, value);
      },
    },
    matchMedia() { return mediaQuery; },
    addEventListener(type, callback) {
      windowListeners.set(type, callback);
    },
  };
  const document = {
    documentElement: { dataset: {} },
    querySelector(selector) { return elements.get(selector); },
  };
  vm.runInNewContext(settingsSource, { window, document });
  return {
    document,
    elements,
    location,
    mediaListeners,
    values,
    window,
    setSystemReducedMotion(value) {
      osReducedMotion = value;
      mediaListeners.get("change")({ matches: value });
    },
  };
}

async function waitForRoster(app) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (app.elements.get("#roster-count").textContent.includes("characters")) {
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("Roster did not finish loading.");
}

function elementText(element) {
  return [
    element.textContent,
    ...element.children.map(elementText),
  ].filter(Boolean).join(" ");
}

function getMappedImageFiles(characters) {
  const files = new Set();
  const visit = (value) => {
    if (Array.isArray(value)) {
      for (const child of value) visit(child);
    } else if (value && typeof value === "object") {
      if (typeof value.file === "string") files.add(value.file);
      for (const child of Object.values(value)) visit(child);
    }
  };
  visit(characters);
  return files;
}

test("shows roulette artwork and the shop icon in the empty state", async () => {
  assert.equal(
    siteAssets.selection.rouletteStart,
    "assets/ui/Umamusume UI sprites/utx_txt_roulette_start_00.png"
  );
  assert.equal(
    siteAssets.icons.shop,
    "assets/ui/Umamusume UI sprites/utx_ico_shop_097.png"
  );
  assert.ok(fs.existsSync(path.join(siteRoot, siteAssets.selection.rouletteStart)));
  assert.ok(fs.existsSync(path.join(siteRoot, siteAssets.icons.shop)));
  assert.match(indexMarkup, /id="roulette-empty-image"[\s\S]*?data-asset="selection\.rouletteStart"/);
  assert.match(indexMarkup, /id="featured-image"[\s\S]*?data-asset="characters\.placeholder"/);
  assert.match(indexMarkup, /data-asset="icons\.shop"/);
  assert.match(indexMarkup, /SELECT A TRAINEE !!/);
  assert.match(
    styleSheet,
    /#character-slot-trigger:not\(\[data-selected="true"\]\) #roulette-empty-image\s*\{\s*display:\s*block;/
  );
  const emptyImageStyles = styleSheet.match(
    /#character-slot-trigger:not\(\[data-selected="true"\]\) #roulette-empty-image\s*\{([^}]*)\}/
  )?.[1];
  assert.ok(emptyImageStyles, "the empty-state sprite should have a dedicated CSS rule");
  assert.doesNotMatch(emptyImageStyles, /background(?:-color|-image)?\s*:/);
  assert.match(
    styleSheet,
    /#character-slot-trigger\[data-selected="true"\] #roulette-empty-image\s*\{\s*display:\s*none;/
  );
  assert.match(
    styleSheet,
    /#character-slot-trigger:not\(\[data-selected="true"\]\) #featured-image\s*,\s*#character-slot-trigger\[data-selected="true"\] #roulette-empty-image\s*\{\s*display:\s*none;/
  );
  assert.match(
    styleSheet,
    /#character-slot-trigger\[data-selected="true"\] \.art-caption\s*\{\s*display:\s*none;/
  );

  const app = createApp();
  await waitForRoster(app);
  assert.equal(
    app.elements.get("#roulette-empty-image").src,
    siteAssets.selection.rouletteStart
  );
  assert.equal(app.elements.get("#featured-image").src, siteAssets.characters.placeholder);
  assert.equal(app.elements.get("#empty-state-caption").textContent, "SELECT A TRAINEE !!");

  const card = app.elements.get("#character-grid")
    .querySelectorAll(".character-card")
    .find((item) => item.getAttribute("aria-label").includes("Lucky Lilac"));
  card.dispatch("click");
  assert.equal(app.elements.get("#character-slot-trigger").dataset.selected, "true");
  assert.notEqual(
    app.elements.get("#featured-image").src,
    siteAssets.characters.placeholder,
    "selecting a trainee should replace the initial fallback with its artwork"
  );

  const reloadedApp = createApp();
  await waitForRoster(reloadedApp);
  assert.equal(
    reloadedApp.elements.get("#roulette-empty-image").src,
    siteAssets.selection.rouletteStart,
    "a fresh page state should restore the empty-state sprite"
  );
  assert.equal(reloadedApp.elements.get("#empty-state-caption").textContent, "SELECT A TRAINEE !!");
});

test("uses site/ as the entry point and loads its configuration and assets", async () => {
  assert.ok(fs.statSync(path.join(siteRoot, "index.html")).isFile());
  assert.match(indexMarkup, /href="css\/style\.css"/);
  assert.match(indexMarkup, /src="js\/config\.js"/);
  assert.match(indexMarkup, /src="js\/app\.js"/);

  const requests = [];
  const cssProperties = new Map();
  const resolvedAssets = [];
  const themeColor = { setAttribute(name, value) { this[name] = value; } };
  const document = {
    baseURI: "http://127.0.0.1:8000/",
    documentElement: {
      style: { setProperty(name, value) { cssProperties.set(name, value); } },
    },
    querySelector() { return themeColor; },
    querySelectorAll() { return resolvedAssets; },
  };
  class FakeImage {
    set src(value) {
      this.value = value;
      this.onload();
    }
  }
  const configWindow = {};
  const payloads = {
    "config/theme.json": siteTheme,
    "config/assets.json": siteAssets,
  };
  vm.runInNewContext(configSource, {
    window: configWindow,
    document,
    URL,
    Image: FakeImage,
    fetch: async (url) => {
      requests.push(url);
      return { ok: true, json: async () => payloads[url] };
    },
    console,
  });
  await configWindow.siteConfigReady;

  assert.deepEqual(requests, ["config/theme.json", "config/assets.json"]);
  assert.equal(configWindow.siteConfig.getAsset("selection.trainingTitle"),
    new URL(siteAssets.selection.trainingTitle, document.baseURI).href);
  assert.equal(themeColor.content, siteTheme.colors.page);
  assert.ok(cssProperties.has("--theme-colors-page"));
  assert.equal(
    cssProperties.get("--theme-typography-body-family"),
    siteTheme.typography.bodyFamily
  );
  assert.equal(
    cssProperties.get("--theme-typography-display-family"),
    siteTheme.typography.displayFamily
  );

  const configuredPaths = [];
  const collectPaths = (value) => {
    for (const child of Object.values(value)) {
      if (child && typeof child === "object") {
        collectPaths(child);
      } else if (typeof child === "string" && child.startsWith("assets/")) {
        configuredPaths.push(child);
      }
    }
  };
  collectPaths(siteAssets);
  assert.ok(configuredPaths.length > 0);
  for (const assetPath of configuredPaths) {
    assert.ok(fs.statSync(path.join(siteRoot, assetPath)).isFile(), `${assetPath} should exist in site/`);
  }
});

test("uses the bundled UDKakugo font faces throughout the site", () => {
  const expectedFonts = [
    { file: "FOT-UDKakugo_LargePr6N-EL.otf", weight: 200 },
    { file: "FOT-UDKakugo_LargePr6N-R.otf", weight: 400 },
    { file: "FOT-UDKakugo_LargePr6N-E.otf", weight: 800 },
  ];
  const fontFaces = [...styleSheet.matchAll(/@font-face\s*\{([^}]+)\}/g)]
    .map((match) => match[1]);

  assert.equal(fontFaces.length, expectedFonts.length + 1);
  for (const { file, weight } of expectedFonts) {
    const fontFace = fontFaces.find((face) => face.includes(`../assets/fonts/${file}`));
    assert.ok(fontFace, `${file} should be referenced by a local @font-face`);
    assert.match(fontFace, /font-family:\s*"FOT UDKakugo"/);
    assert.match(fontFace, new RegExp(`font-weight:\\s*${weight}\\s*;`));
    assert.match(fontFace, /font-style:\s*normal\s*;/);
    assert.ok(fs.statSync(path.join(siteRoot, "assets", "fonts", file)).isFile());
  }

  assert.equal(siteTheme.typography.bodyFamily, '"FOT UDKakugo", sans-serif');
  assert.equal(siteTheme.typography.displayFamily, '"FOT UDKakugo", sans-serif');
  assert.match(styleSheet, /button,\s*input,\s*select,\s*textarea\s*\{\s*font:\s*inherit;/);
  const boldFontFace = fontFaces.find((face) => face.includes('font-family: "FOT UDKakugo E"'));
  assert.ok(boldFontFace, "the E face should have an explicit family for reliable selection");
  assert.match(boldFontFace, /font-weight:\s*800\s*;/);
  assert.match(styleSheet, /\.brand-subtitle\s*\{[^}]*font-family:\s*"FOT UDKakugo E", sans-serif;[^}]*font-weight:\s*800;/);
  assert.match(styleSheet, /\.character-profile-heading\s*\{[^}]*font-family:\s*"FOT UDKakugo E", sans-serif;[^}]*font-weight:\s*800;/);
});

test("places unavailable animation actions in responsive icon tiles", () => {
  const playerPosition = indexMarkup.indexOf('id="video-frame"');
  const actionsPosition = indexMarkup.indexOf('class="animation-actions"');
  assert.ok(actionsPosition > playerPosition, "action tiles should sit below the animation player");

  const tileButtons = [...indexMarkup.matchAll(
    /<button class="download-button feature-tile" type="button" disabled>([\s\S]*?)<\/button>/g
  )];
  assert.equal(tileButtons.length, 2);
  assert.match(tileButtons[0][1], /Download unavailable rn/);
  assert.match(tileButtons[1][1], /Skill Animation unavailable rn/);
  for (const [, markup] of tileButtons) {
    assert.match(markup, /class="feature-tile-icon" aria-hidden="true">\?<\/span>/);
  }
  assert.match(styleSheet, /\.animation-actions\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(2,/);
  assert.match(styleSheet, /\.feature-tile-icon\s*\{/);
  assert.match(styleSheet, /@media \(max-width: 520px\)[\s\S]*?\.download-button\s*\{/);
});

test("opens and closes the responsive Settings modal without changing Library state", () => {
  assert.doesNotMatch(indexMarkup, /TRAINING ROSTER|topbar-status|status-light/);
  const settingsButtonRule = styleSheet.match(/\.settings-nav-button\s*\{([^}]+)\}/)?.[1];
  assert.ok(settingsButtonRule);
  assert.doesNotMatch(settingsButtonRule, /font\s*:/, "Settings should inherit the navigation typography");
  const navTextRule = styleSheet.match(/\.header-nav-link\s*\{([^}]+)\}/)?.[1];
  assert.ok(navTextRule);
  assert.match(navTextRule, /font-size:\s*12px/);
  assert.doesNotMatch(navTextRule, /text-transform:\s*uppercase/);
  assert.match(indexMarkup, /<a id="library-nav"[^>]*href="#library"[^>]*>Library<\/a>/);
  assert.match(indexMarkup, /<button id="settings-nav"[^>]*aria-controls="settings-modal"/);
  assert.match(indexMarkup, /<dialog id="settings-modal" class="archive-selection-modal settings-modal"/);
  assert.match(indexMarkup, /<div class="archive-selection-content">[\s\S]*?id="settings-title"/);
  assert.match(styleSheet, /@media \(max-width: 520px\)[\s\S]*?\.header-nav-link\s*\{/);
  assert.match(styleSheet, /@media \(max-width: 520px\)[\s\S]*?\.settings-group\s*\{/);
  assert.match(styleSheet, /\.archive-selection-modal::backdrop\s*\{/);
  assert.match(styleSheet, /\.archive-selection-modal\[open\]::backdrop\s*\{[^}]*opacity:\s*1;/);
  assert.match(styleSheet, /\.archive-selection-modal\[open\]\s*\{[^}]*opacity:\s*1;[^}]*transform:\s*none;/);

  const app = createSettingsHarness();
  const modal = app.elements.get("#settings-modal");
  const settingsButton = app.elements.get("#settings-nav");
  const librarySelection = app.elements.get("#selection-title");
  librarySelection.textContent = "Special Week";

  settingsButton.dispatch("click");
  assert.equal(modal.open, true);
  assert.equal(settingsButton.getAttribute("aria-expanded"), "true");
  modal.dispatch("click", { target: app.elements.get("#settings-panel") });
  assert.equal(modal.open, true, "clicking inside the panel must leave it open");

  settingsButton.dispatch("click");
  assert.equal(modal.open, false, "clicking Settings again should close the overlay");
  assert.equal(settingsButton.getAttribute("aria-expanded"), "false");

  settingsButton.dispatch("click");
  modal.dispatch("click");
  assert.equal(modal.open, false, "clicking the backdrop should close the overlay");
  settingsButton.dispatch("click");
  app.elements.get("#close-settings").dispatch("click");
  assert.equal(modal.open, false, "the close button should dismiss the overlay");
  settingsButton.dispatch("click");
  modal.dispatch("cancel");
  assert.equal(modal.open, false, "Escape should close the native modal dialog");
  assert.equal(librarySelection.textContent, "Special Week", "Library selection should be preserved");
  assert.equal(app.location.hash, "#library", "opening Settings should not navigate away from Library");
});

test("persists UI animation toggle and intensity preferences", () => {
  const app = createSettingsHarness();
  const root = app.document.documentElement;
  const animationToggle = app.elements.get("#ui-animations-toggle");
  const intensity = app.elements.get("#animation-intensity");

  assert.equal(animationToggle.checked, true);
  assert.equal(intensity.value, "normal");
  assert.equal(intensity.disabled, false);

  animationToggle.checked = false;
  animationToggle.dispatch("change");
  assert.equal(intensity.disabled, true);
  assert.equal(root.dataset.uiAnimations, "off");
  assert.equal(root.dataset.effectiveUiMotion, "off");
  assert.equal(app.values.get("umaverse.preferences"), JSON.stringify({
    animationsEnabled: false,
    intensity: "normal",
    reducedMotion: "system",
  }));

  const restored = createSettingsHarness({ values: app.values });
  assert.equal(restored.elements.get("#ui-animations-toggle").checked, false);
  assert.equal(restored.elements.get("#animation-intensity").disabled, true);
  restored.elements.get("#ui-animations-toggle").checked = true;
  restored.elements.get("#ui-animations-toggle").dispatch("change");
  restored.elements.get("#animation-intensity").value = "subtle";
  restored.elements.get("#animation-intensity").dispatch("change");

  const refreshed = createSettingsHarness({ values: app.values });
  assert.equal(refreshed.elements.get("#ui-animations-toggle").checked, true);
  assert.equal(refreshed.elements.get("#animation-intensity").value, "subtle");
  assert.equal(refreshed.document.documentElement.dataset.motionIntensity, "subtle");
  assert.match(styleSheet, /:root\[data-motion-intensity="subtle"\]\s*\{[^}]*--ui-motion-fast:\s*80ms;/);
  assert.match(styleSheet, /:root\[data-effective-ui-motion="off"\]\s*\{[^}]*--ui-outfit-hover-transform:\s*none;/);
});

test("respects system reduced motion and permits explicit motion choices", () => {
  const app = createSettingsHarness({ osReducedMotion: true });
  const reducedMotion = app.elements.get("#reduced-motion-mode");
  const root = app.document.documentElement;
  assert.equal(reducedMotion.value, "system");
  assert.equal(root.dataset.reducedMotion, "on");
  assert.equal(root.dataset.effectiveUiMotion, "off");
  reducedMotion.value = "allow";
  reducedMotion.dispatch("change");
  assert.equal(root.dataset.reducedMotion, "off");
  assert.equal(root.dataset.effectiveUiMotion, "on");
  reducedMotion.value = "system";
  reducedMotion.dispatch("change");
  assert.equal(root.dataset.effectiveUiMotion, "off");
  app.setSystemReducedMotion(false);
  assert.equal(root.dataset.effectiveUiMotion, "on");
  const refreshed = createSettingsHarness({ values: app.values, osReducedMotion: false });
  assert.equal(refreshed.elements.get("#settings-status").textContent,
    "Using system reduced-motion preference (off).");
  refreshed.elements.get("#reduced-motion-mode").value = "reduce";
  refreshed.elements.get("#reduced-motion-mode").dispatch("change");
  const reduced = createSettingsHarness({ values: app.values, osReducedMotion: false });
  assert.equal(reduced.elements.get("#reduced-motion-mode").value, "reduce");
  assert.equal(reduced.elements.get("#settings-status").textContent,
    "Reduced motion is always enabled.");
});

test("falls back safely from invalid saved animation preferences", () => {
  const values = new Map([["umaverse.preferences", "{invalid json"]]);
  const app = createSettingsHarness({ values });
  assert.equal(app.elements.get("#ui-animations-toggle").checked, true);
  assert.equal(app.elements.get("#animation-intensity").value, "normal");
  assert.equal(app.elements.get("#reduced-motion-mode").value, "system");
});

test("keeps animation settings usable when localStorage is unavailable", () => {
  const app = createSettingsHarness({ storageThrows: true });
  assert.equal(app.elements.get("#ui-animations-toggle").checked, true);
  app.elements.get("#ui-animations-toggle").checked = false;
  app.elements.get("#ui-animations-toggle").dispatch("change");
  assert.equal(app.document.documentElement.dataset.effectiveUiMotion, "off");
  assert.equal(
    app.elements.get("#settings-status").textContent,
    "Preferences apply for this visit, but could not be saved."
  );
});

test("loads all archive characters, local images, outfits, and preserves animations", async () => {
  const app = createApp({ reducedMotion: false });
  await waitForRoster(app);
  const { characters, catalogRecords } = app.window.__umaArchiveTest();

  assert.equal(catalogRecords.length, 231);
  assert.equal(characters.length, 128);
  assert.equal(new Set(characters.map((character) => character.id)).size, 128);
  assert.equal(new Set(characters.map((character) => character.apiCharacter.id)).size, 128);
  assert.ok(characters.every((character) => character.apiCharacter));
  assert.equal(characters.reduce((count, character) => count + character.apiOutfits.length, 0), 265);
  assert.equal(characterData.characters.length, 146);
  assert.equal(outfitData.outfits.length, 276);
  const mappedImages = getMappedImageFiles(characterData.characters);
  assert.equal(mappedImages.size, 738);
  for (const file of mappedImages) {
    assert.ok(
      fs.statSync(path.join(umapyoiRoot, ...file.split("/"))).isFile(),
      `${file} should exist in the published data collection`
    );
  }
  for (const character of characters) {
    for (const field of ["thumb_img", "sns_icon"]) {
      const file = character.apiCharacter.image_files[field].file;
      assert.ok(file, `${character.name} should have a local ${field} mapping`);
      assert.ok(
        fs.statSync(path.join(umapyoiRoot, file)).isFile(),
        `${character.name} ${field} file should exist`
      );
    }
  }
  assert.deepEqual(app.requests, [
    "data/gacha_animation.json",
    "data/umapyoi/characters.json",
    "data/umapyoi/outfits.json",
  ]);

  const silenceCard = app.elements.get("#character-grid")
    .querySelectorAll(".character-card")
    .find((card) => card.getAttribute("aria-label").includes("Silence Suzuka"));
  const cardImage = silenceCard.children[0].children[0];
  assert.match(cardImage.src, /data\/umapyoi\/downloads\/Umamusume\/Silence%20Suzuka\/Profile\/thumb_img/);
  cardImage.onerror();
  assert.match(cardImage.src, /data\/umapyoi\/downloads\/Umamusume\/Silence%20Suzuka\/Profile\/sns_icon/);
  cardImage.onerror();
  assert.equal(cardImage.src, siteAssets.characters.placeholder);
  cardImage.onerror();
  assert.equal(cardImage.hidden, true);

  const search = app.elements.get("#character-search");
  search.value = "Special Week";
  search.dispatch("input");
  assert.equal(app.elements.get("#roster-count").textContent, "1 / 128 characters");

  search.value = "";
  search.dispatch("input");
  const specialWeekCard = app.elements.get("#character-grid")
    .querySelectorAll(".character-card")
    .find((card) => card.getAttribute("aria-label").includes("Special Week"));
  specialWeekCard.dispatch("click");
  assert.equal(app.elements.get("#outfit-options").children.length, 3);
  const specialWeekOptions = app.elements.get("#outfit-options").children;
  assert.deepEqual(
    specialWeekOptions.map((option) => option.querySelectorAll(".outfit-thumbnail")[0].src),
    [
      siteAssets.icons.outfitCategories.uniform,
      siteAssets.icons.outfitCategories.conceptArt,
      siteAssets.icons.outfitCategories.startingFuture,
    ],
    "gallery representatives should use their mapped thumbnail icons"
  );
  assert.ok(
    specialWeekOptions.every((option) => option.querySelectorAll(".outfit-category-icon").length === 0),
    "outfit labels should not have the extra category star"
  );
  const details = app.elements.get("#character-details");
  const profile = details.querySelectorAll(".character-profile")[0];
  assert.ok(profile, "selecting a character should render its profile");
  assert.match(elementText(profile), /Special Week/);
  assert.match(elementText(profile), /スペシャルウィーク/);
  assert.match(elementText(profile), /Gonna do 'er best/);
  assert.match(elementText(profile), /My name is Special Week/);
  assert.ok(profile.querySelectorAll(".character-profile-icon").length === 1);
  assert.match(
    profile.querySelectorAll(".character-profile-icon")[0].src,
    /data\/umapyoi\/downloads\/Umamusume\/Special%20Week\/Profile\/sns_icon/
  );
  assert.ok(profile.querySelectorAll(".character-detail").some((fact) => fact.dataset.field === "birthday"));
  assert.ok(profile.querySelectorAll(".character-detail").some((fact) => fact.dataset.field === "height"));
  const additionalFacts = profile.querySelectorAll(".character-profile-more")[0];
  assert.ok(additionalFacts, "available character trivia should be included");
  assert.equal(additionalFacts.open, false, "additional facts should start collapsed");

  const profileIcon = profile.querySelectorAll(".character-profile-icon")[0];
  profileIcon.onerror();
  assert.match(profileIcon.src, /data\/umapyoi\/downloads\/Umamusume\/Special%20Week\/Profile\/thumb_img/);
  profileIcon.onerror();
  assert.equal(profileIcon.src, siteAssets.characters.placeholder);

  assert.equal(profile.style.getPropertyValue("--profile-color-main"), "#EE6DCB");
  assert.equal(profile.style.getPropertyValue("--profile-color-sub"), "#FFDEF9");
  const alternateOutfit = app.elements.get("#outfit-options").children[1];
  assert.equal(
    app.elements.get("#outfit-options").children[0]
      .querySelectorAll(".outfit-category-icon").length,
    0
  );
  const selectedRecord = catalogRecords.find((record) => record.id === alternateOutfit.dataset.characterId);
  const playerCount = app.playerCalls.length;
  alternateOutfit.dispatch("click");
  assert.equal(app.elements.get("#selection-title").textContent, "Special Week");
  assert.strictEqual(
    details.querySelectorAll(".character-profile")[0],
    profile,
    "changing outfits should not rerender character profile information"
  );
  assert.equal(
    elementText(details.querySelectorAll(".character-profile")[0]),
    elementText(profile),
    "changing outfits should not change the character profile"
  );
  assert.equal(
    app.elements.get("#selection-index").textContent,
    `CATALOG ENTRY ${String(selectedRecord.index + 1).padStart(3, "0")}`
  );
  assert.equal(app.playerCalls.at(-1).videoId, new URL(selectedRecord.data.animation_url).searchParams.get("v"));
  assert.ok(alternateOutfit.classList.contains("outfit-feedback"));
  alternateOutfit.dispatch("click");
  assert.equal(app.playerCalls.length, playerCount + 1, "reselecting the active video should not reload YouTube");

  const tokaiTeioCard = app.elements.get("#character-grid")
    .querySelectorAll(".character-card")
    .find((card) => card.getAttribute("aria-label").includes("Tokai Teio"));
  tokaiTeioCard.dispatch("click");
  const switchedProfile = details.querySelectorAll(".character-profile")[0];
  assert.match(elementText(switchedProfile), /トウカイテイオー/);
  assert.equal(switchedProfile.style.getPropertyValue("--profile-color-main"), "#3376D2");

  const libraryState = {
    title: app.elements.get("#selection-title").textContent,
    outfit: app.elements.get("#selected-outfit").textContent,
    artwork: app.elements.get("#featured-image").src,
    index: app.elements.get("#selection-index").textContent,
  };
  app.elements.get("#settings-nav").dispatch("click");
  assert.equal(app.elements.get("#settings-modal").open, true);
  app.elements.get("#close-settings").dispatch("click");
  assert.equal(app.elements.get("#settings-modal").open, false);
  assert.deepEqual({
    title: app.elements.get("#selection-title").textContent,
    outfit: app.elements.get("#selected-outfit").textContent,
    artwork: app.elements.get("#featured-image").src,
    index: app.elements.get("#selection-index").textContent,
  }, libraryState, "opening and closing Settings must preserve the active Library selection");

  app.elements.get("#surprise-button").dispatch("click");
  assert.equal(app.elements.get("#selection-index").textContent, "CATALOG ENTRY 001");
  assert.equal(app.elements.get("#surprise-button").disabled, false);
  assert.ok(app.playerCalls.length >= 3);
});

test("keeps Surprise Me functional without running its roulette when UI motion is disabled", async () => {
  const app = createApp({ reducedMotion: false, effectiveMotionOff: true });
  await waitForRoster(app);
  const timeoutCount = app.windowTimeoutCalls;

  app.elements.get("#surprise-button").dispatch("click");

  assert.equal(app.elements.get("#selection-index").textContent, "CATALOG ENTRY 001");
  assert.equal(app.elements.get("#surprise-button").disabled, false);
  assert.equal(app.windowTimeoutCalls, timeoutCount, "disabled UI motion should skip roulette delays");
  assert.ok(app.playerCalls.length > 0, "selection should still initialize its animation player");
});

test("coordinates motion feedback across cards, outfits, player, action tiles, and Surprise Me", async () => {
  const cardHoverRule = styleSheet.match(/\.character-card:hover:not\(\.roulette-highlight\)\s*\{([^}]+)\}/)?.[1];
  assert.ok(cardHoverRule, "unselected cards should retain their hover state");
  assert.match(cardHoverRule, /transform:\s*var\(--ui-card-hover-transform\)/);
  assert.match(styleSheet, /--ui-card-hover-transform:\s*perspective\(700px\) rotateX\(5deg\) rotateY\(-6deg\)[^;]*scale\(1\.05\)/);
  assert.match(styleSheet, /--ui-card-selected-hover-transform:\s*perspective\(700px\) rotateX\(7deg\) rotateY\(-8deg\)[^;]*scale\(1\.065\)/);
  assert.match(styleSheet, /:root\[data-motion-intensity="subtle"\]\s*\{[^}]*--ui-card-hover-transform:\s*perspective\(700px\) rotateX\(1\.5deg\)/);
  assert.match(styleSheet, /:root\[data-motion-intensity="subtle"\]\s*\{[^}]*--ui-card-selected-hover-transform:\s*perspective\(700px\) rotateX\(3deg\)/);
  assert.match(styleSheet, /:root\[data-effective-ui-motion="off"\]\s*\{[^}]*--ui-card-hover-transform:\s*none;/);
  assert.match(styleSheet, /@media \(hover: hover\) and \(pointer: fine\)[\s\S]*?\.character-card:hover:not\(\.roulette-highlight\)[\s\S]*?\.character-card\[aria-pressed="true"\]:hover/);
  assert.match(styleSheet, /--theme-shadows-roster-card-selected-hover:\s*0 0 0 3px/);
  assert.match(styleSheet, /\.character-card\[aria-pressed="true"\]:hover:not\(\.roulette-highlight\)[\s\S]*?box-shadow:\s*var\(--theme-shadows-roster-card-selected-hover\)/);
  assert.match(styleSheet, /\.character-card\[aria-pressed="true"\]\s*\{[^}]*transform:\s*var\(--ui-card-selected-transform\);[^}]*z-index:\s*3;/);
  assert.match(styleSheet, /\.character-card\[aria-pressed="true"\]\s*\{[^}]*transform-origin:\s*center center;/);
  assert.match(styleSheet, /\.character-card\[aria-pressed="true"\]:hover:not\(\.roulette-highlight\)\s*\{[^}]*transform:\s*var\(--ui-card-selected-hover-transform\)/);
  assert.match(styleSheet, /\.character-card\.roulette-highlight\s*\{[^}]*transform:\s*var\(--ui-card-highlight-transform\)/);
  assert.match(styleSheet, /\.character-card\.roulette-highlight\s*\{[^}]*transform-origin:\s*center center;/);
  assert.match(styleSheet, /\.character-card\.roulette-highlight\s*\{[^}]*z-index:\s*4;/);
  assert.match(styleSheet, /--ui-card-selected-transform:\s*perspective\(700px\) rotateX\(6deg\) rotateY\(-7deg\) scale\(1\.04\)/);
  assert.match(styleSheet, /--ui-card-selected-hover-transform:\s*perspective\(700px\) rotateX\(7deg\) rotateY\(-8deg\)[^;]*scale\(1\.065\)/);
  assert.match(styleSheet, /--ui-card-highlight-transform:\s*perspective\(700px\) rotateX\(7deg\) rotateY\(-8deg\)[^;]*scale\(1\.06\)/);
  assert.match(styleSheet, /:root\[data-motion-intensity="subtle"\]\s*\{[^}]*--ui-card-selected-transform:\s*perspective\(700px\) rotateX\(2deg\)/);
  assert.match(styleSheet, /:root\[data-motion-intensity="subtle"\]\s*\{[^}]*--ui-card-highlight-transform:\s*perspective\(700px\) rotateX\(2\.5deg\)/);
  assert.match(styleSheet, /:root\[data-effective-ui-motion="off"\]\s*\{[^}]*--ui-card-highlight-transform:\s*none;/);
  assert.match(styleSheet, /:root\[data-effective-ui-motion="off"\]\s*\{[^}]*--ui-card-selected-transform:\s*none;/);
  assert.match(styleSheet, /\.character-grid\s*\{[^}]*overflow-y:\s*auto;[^}]*padding:\s*10px;/);
  assert.match(styleSheet, /@media \(max-width: 360px\)[\s\S]*?\.character-grid\s*\{\s*grid-template-columns:\s*repeat\(2,/);
  assert.match(appSource, /if \(archiveSelection\.open\) \{\s*archiveSelection\.close\(\);/);
  assert.match(styleSheet, /\.outfit-option\[aria-pressed="true"\][\s\S]*?transition:/);
  assert.match(styleSheet, /\.outfit-option\.outfit-feedback[\s\S]*?animation:\s*outfit-selection-feedback/);
  assert.match(styleSheet, /\.video-placeholder\s*\{[\s\S]*?transition:/);
  assert.match(styleSheet, /\.download-button:not\(:disabled\):hover/);
  assert.match(styleSheet, /\.download-button:disabled:hover,[\s\S]*?transform:\s*none/);
  assert.match(styleSheet, /\.character-slot-trigger\.surprise-reveal[\s\S]*?animation:\s*trainee-reveal/);
  assert.match(styleSheet, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?animation:\s*none !important/);

  const app = createApp({ reducedMotion: false, motionIntensity: "subtle" });
  await waitForRoster(app);
  app.elements.get("#surprise-button").dispatch("click");
  assert.equal(app.elements.get("#selection-index").textContent, "CATALOG ENTRY 001");
  assert.ok(app.elements.get("#character-slot-trigger").classList.contains("surprise-reveal"));
  assert.equal(app.windowTimeoutCalls, 5, "subtle roulette should use five short delays");
});

test("missing character metadata leaves the catalog usable with placeholder images", async () => {
  const app = createApp({ includeMetadata: false });
  await waitForRoster(app);
  const { characters, catalogRecords } = app.window.__umaArchiveTest();

  assert.equal(catalogRecords.length, 231);
  assert.equal(characters.length, 128);
  assert.ok(characters.every((character) => character.apiCharacter === null));
  const firstCardImage = app.elements.get("#character-grid").querySelectorAll(".character-card")[0]
    .children[0].children[0];
  assert.equal(firstCardImage.src, siteAssets.characters.placeholder);
  app.elements.get("#character-grid").querySelectorAll(".character-card")[0].dispatch("click");
  assert.equal(
    app.elements.get("#character-details").children[0].textContent,
    "Character profile is unavailable."
  );
  assert.ok(app.warnings.length > 0);
});

test("omits unavailable profile fields and ignores invalid character colors", async () => {
  const records = JSON.parse(JSON.stringify(characterData));
  const tokaiTeio = records.characters.find((character) => character.name_en === "Tokai Teio");
  Object.assign(tokaiTeio, {
    color_main: "url(https://invalid.example/color)",
    color_sub: "not-a-color",
  });
  for (const field of [
    "birth_day",
    "birth_month",
    "profile",
    "slogan",
    "height",
    "grade",
    "residence",
    "strengths",
    "weaknesses",
    "ears_fact",
    "tail_fact",
    "family_fact",
  ]) {
    delete tokaiTeio[field];
  }

  const app = createApp({ characterRecords: records });
  await waitForRoster(app);
  const tokaiTeioCard = app.elements.get("#character-grid")
    .querySelectorAll(".character-card")
    .find((card) => card.getAttribute("aria-label").includes("Tokai Teio"));
  tokaiTeioCard.dispatch("click");

  const profile = app.elements.get("#character-details").querySelectorAll(".character-profile")[0];
  assert.ok(profile, "the available name and icon should still render");
  assert.match(elementText(profile), /Tokai Teio/);
  assert.equal(profile.querySelectorAll(".character-detail").length, 0);
  assert.equal(profile.querySelectorAll(".character-profile-more").length, 0);
  assert.equal(profile.querySelectorAll(".character-profile-text").length, 0);
  assert.equal(profile.querySelectorAll(".character-profile-slogan").length, 0);
  assert.equal(profile.style.getPropertyValue("--profile-color-main"), "");
  assert.equal(profile.style.getPropertyValue("--profile-color-sub"), "");
});

test("keeps featured artwork on Racewear while outfit thumbnails retain category icons", async () => {
  const app = createApp();
  await waitForRoster(app);
  const cards = app.elements.get("#character-grid").querySelectorAll(".character-card");
  const luckyLilac = cards.find((card) => card.getAttribute("aria-label").includes("Lucky Lilac"));
  luckyLilac.dispatch("click");

  const luckyThumbnail = app.elements.get("#outfit-options").children[0].children[0];
  const featuredImage = app.elements.get("#featured-image");
  assert.equal(luckyThumbnail.src, siteAssets.icons.outfitCategories.conceptArt);
  assert.match(featuredImage.src, /data\/umapyoi\/downloads\/Umamusume\/Lucky%20Lilac\/Gallery\/Racewear\//);
  assert.equal(app.elements.get("#empty-state-caption").textContent, "SELECT A TRAINEE !!");

  const specialWeek = cards.find((card) => card.getAttribute("aria-label").includes("Special Week"));
  specialWeek.dispatch("click");
  const options = app.elements.get("#outfit-options").children;
  assert.equal(options.length, 3, "Special Week should retain its catalog outfit choices");
  assert.deepEqual(
    options.map((option) => option.children[0].src),
    [
      siteAssets.icons.outfitCategories.uniform,
      siteAssets.icons.outfitCategories.conceptArt,
      siteAssets.icons.outfitCategories.startingFuture,
    ],
    "thumbnail stars should follow each representative gallery category"
  );
  options[1].dispatch("click");
  assert.match(featuredImage.src, /Gallery\/Racewear\//);
});

test("uses unique exact gallery-label matches and falls back when galleries are unavailable", async () => {
  const matchingRecords = JSON.parse(JSON.stringify(characterData));
  const tokaiTeio = matchingRecords.characters.find((character) => character.name_en === "Tokai Teio");
  tokaiTeio.image_gallery.find((category) => category.label_en === "Uniform").label_en = "Anime Collab";
  tokaiTeio.image_gallery.find((category) => category.label_en === "Racewear").label_en = "Festival";

  const app = createApp({ characterRecords: matchingRecords });
  await waitForRoster(app);
  const tokaiTeioCard = app.elements.get("#character-grid")
    .querySelectorAll(".character-card")
    .find((card) => card.getAttribute("aria-label").includes("Tokai Teio"));
  tokaiTeioCard.dispatch("click");

  const options = app.elements.get("#outfit-options").children;
  const collabOption = options.find((option) => option.getAttribute("aria-label").includes("Anime Collab"));
  const festivalOption = options.find((option) => option.getAttribute("aria-label").includes("Festival"));
  collabOption.dispatch("click");
  assert.equal(collabOption.children[0].src, siteAssets.icons.outfitCategories.uniform);
  assert.equal(app.elements.get("#featured-image").src, siteAssets.characters.placeholder);
  assert.equal(app.elements.get("#empty-state-caption").textContent, "SELECT A TRAINEE !!");

  festivalOption.dispatch("click");
  assert.equal(festivalOption.children[0].src, siteAssets.icons.outfitCategories.uniform);
  assert.equal(app.elements.get("#featured-image").src, siteAssets.characters.placeholder);

  const missingGalleryRecords = JSON.parse(JSON.stringify(characterData));
  const missingRacewearCharacter = missingGalleryRecords.characters
    .find((character) => character.name_en === "Lucky Lilac");
  const nonRacewearGallery = missingRacewearCharacter.image_gallery
    .find((category) => category.label_en !== "Racewear");
  assert.ok(nonRacewearGallery, "the fallback case should have a non-Racewear gallery");
  missingRacewearCharacter.image_gallery = [nonRacewearGallery];
  const missingGalleryApp = createApp({ characterRecords: missingGalleryRecords });
  await waitForRoster(missingGalleryApp);
  const missingGalleryCard = missingGalleryApp.elements.get("#character-grid")
    .querySelectorAll(".character-card")
    .find((card) => card.getAttribute("aria-label").includes("Lucky Lilac"));
  missingGalleryCard.dispatch("click");
  assert.equal(
    missingGalleryApp.elements.get("#outfit-options").children[0].children[0].src,
    siteAssets.icons.outfitCategories.uniform
  );
  assert.equal(
    missingGalleryApp.elements.get("#featured-image").src,
    siteAssets.characters.placeholder
  );
});

test("only Racewear gallery image mappings are published", () => {
  let racewearImages = 0;
  let unpublishedGalleryImages = 0;
  for (const character of characterData.characters) {
    for (const category of character.image_gallery) {
      for (const image of category.images) {
        if (category.label_en === "Racewear") {
          if (image.file) racewearImages += 1;
        } else {
          assert.equal(
            image.file,
            null,
            `${character.name_en} ${category.label_en} must not publish an image path`
          );
          unpublishedGalleryImages += 1;
        }
      }
    }
  }
  assert.equal(racewearImages, 300);
  assert.equal(unpublishedGalleryImages, 974);
});

test("uses the fixed category icon map and hides icons for unknown gallery categories", async () => {
  const expectedIcons = {
    racewear: "assets/ui/Umamusume UI sprites/utx_ico_strong_star_00.png",
    uniform: "assets/ui/Umamusume UI sprites/utx_ico_strong_star_01.png",
    conceptArt: "assets/ui/Umamusume UI sprites/utx_ico_strong_star_02.png",
    startingFuture: "assets/ui/Umamusume UI sprites/utx_ico_strong_star_03.png",
  };
  assert.deepEqual(siteAssets.icons.outfitCategories, expectedIcons);
  for (const file of Object.values(expectedIcons)) {
    assert.ok(fs.statSync(path.join(siteRoot, file)).isFile(), `${file} should exist`);
  }

  const catalog = JSON.parse(JSON.stringify(archive));
  catalog.find((record) => record.character === "Tokai Teio").character = "Tokai Teio (Racewear)";
  catalog.find((record) => record.character === "Tokai Teio (Anime Collab)").character = "Tokai Teio (Uniform)";
  catalog.find((record) => record.character === "Tokai Teio (Festival)").character = "Tokai Teio (Concept Art)";
  catalog.find((record) => record.character === "Mejiro Palmer (Christmas)").character = "Mejiro Palmer (Starting Future)";
  const app = createApp({ catalog });
  await waitForRoster(app);
  const cards = app.elements.get("#character-grid").querySelectorAll(".character-card");
  const tokaiTeioCard = cards.find((card) => card.getAttribute("aria-label").includes("Tokai Teio"));
  tokaiTeioCard.dispatch("click");

  const tokaiOptions = app.elements.get("#outfit-options").children;
  const thumbnailFor = (option) => option.querySelectorAll(".outfit-thumbnail")[0];
  assert.equal(thumbnailFor(tokaiOptions[0]).src, expectedIcons.racewear);
  const uniform = tokaiOptions.find((option) => option.getAttribute("aria-label").includes("Uniform"));
  uniform.dispatch("click");
  assert.equal(thumbnailFor(uniform).src, expectedIcons.uniform);
  const conceptArt = tokaiOptions.find((option) => option.getAttribute("aria-label").includes("Concept Art"));
  conceptArt.dispatch("click");
  assert.equal(thumbnailFor(conceptArt).src, expectedIcons.conceptArt);

  const mejiroPalmerCard = app.elements.get("#character-grid")
    .querySelectorAll(".character-card")
    .find((card) => card.getAttribute("aria-label").includes("Mejiro Palmer"));
  mejiroPalmerCard.dispatch("click");
  const christmasOption = app.elements.get("#outfit-options").children
    .find((option) => option.getAttribute("aria-label").includes("Starting Future"));
  assert.equal(thumbnailFor(christmasOption).src, expectedIcons.startingFuture);

  const unknownRecords = JSON.parse(JSON.stringify(characterData));
  const luckyLilac = unknownRecords.characters.find((character) => character.name_en === "Lucky Lilac");
  luckyLilac.image_gallery.forEach((category, index) => {
    category.label_en = `Unclassified ${index}`;
  });
  const unknownApp = createApp({ characterRecords: unknownRecords });
  await waitForRoster(unknownApp);
  const unknownCard = unknownApp.elements.get("#character-grid")
    .querySelectorAll(".character-card")
    .find((card) => card.getAttribute("aria-label").includes("Lucky Lilac"));
  unknownCard.dispatch("click");
  assert.equal(
    unknownApp.elements.get("#outfit-options").children[0]
      .querySelectorAll(".outfit-category-icon").length,
    0
  );
  assert.equal(
    unknownApp.elements.get("#outfit-options").children[0]
      .querySelectorAll(".outfit-thumbnail")[0].src,
    expectedIcons.uniform,
    "unknown categories should use the configured Uniform icon as a thumbnail fallback"
  );
});

test("serves published data from site/ and keeps downloader state outside the document root", async () => {
  const mimeTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".otf": "font/otf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
  };

  const server = http.createServer(async (req, res) => {
    try {
      const urlPath = new URL(req.url, "http://localhost").pathname;
      const normalizedPath = decodeURIComponent(urlPath);

      if (normalizedPath.includes("..")) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden");
        return;
      }

      if (normalizedPath.endsWith("download_state.json")) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not Found");
        return;
      }

      let filePath = path.join(siteRoot, normalizedPath === "/" ? "index.html" : normalizedPath);

      try {
        const stats = await fs.promises.stat(filePath);
        if (stats.isDirectory()) {
          filePath = path.join(filePath, "index.html");
        }
      } catch {
        // file not found or stat failed
      }

      const fileData = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType = mimeTypes[ext] || "application/octet-stream";

      if (req.method === "HEAD") {
        res.writeHead(200, { "Content-Type": contentType });
        res.end();
      } else {
        res.writeHead(200, { "Content-Type": contentType });
        res.end(fileData);
      }
    } catch (err) {
      if (err.code === "ENOENT") {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not Found");
      } else {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Internal Server Error");
      }
    }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;

  try {
    const base = `http://127.0.0.1:${port}`;
    const getJson = async (url) => {
      const response = await fetch(`${base}${url}`);
      assert.equal(response.status, 200, `${url} should be served`);
      return response.json();
    };
    const [page, catalog, characters, outfits] = await Promise.all([
      fetch(`${base}/`).then(async (response) => {
        assert.equal(response.status, 200);
        return response.text();
      }),
      getJson("/data/gacha_animation.json"),
      getJson("/data/umapyoi/characters.json"),
      getJson("/data/umapyoi/outfits.json"),
    ]);
    const settingsScript = await fetch(`${base}/js/settings.js`);
    assert.equal(settingsScript.status, 200, "settings preferences script should be served");
    assert.match(page, /UmaVerse - Animation Library/);
    assert.equal(catalog.length, 231);
    assert.equal(characters.characters.length, 146);
    assert.equal(outfits.outfits.length, 276);

    for (const font of [
      "FOT-UDKakugo_LargePr6N-EL.otf",
      "FOT-UDKakugo_LargePr6N-R.otf",
      "FOT-UDKakugo_LargePr6N-E.otf",
    ]) {
      const response = await fetch(`${base}/assets/fonts/${encodeURIComponent(font)}`, {
        method: "HEAD",
      });
      assert.equal(response.status, 200, `${font} should be served from site/assets/fonts/`);
    }

    const mappedFiles = [...getMappedImageFiles(characters.characters)];
    assert.equal(mappedFiles.length, 738);
    const unavailableFiles = [];
    for (let offset = 0; offset < mappedFiles.length; offset += 32) {
      const batch = mappedFiles.slice(offset, offset + 32);
      const responses = await Promise.all(batch.map(async (file) => {
        const imagePath = file.split("/").map(encodeURIComponent).join("/");
        const response = await fetch(`${base}/data/umapyoi/${imagePath}`, { method: "HEAD" });
        return response.status === 200 ? null : file;
      }));
      unavailableFiles.push(...responses.filter(Boolean));
    }
    assert.deepEqual(unavailableFiles, [], "all mapped downloader images should be served");

    const privateStateResponse = await fetch(`${base}/data/umapyoi/download_state.json`);
    assert.equal(privateStateResponse.status, 404, "downloader state should not be exposed");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
