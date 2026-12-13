(() => {
  "use strict";

  const SETTINGS_KEY = "rcdl_settings";
  const MARK_ATTR = "data-rcdl-injected";
  const OBSERVER_WINDOW_MS = 450;

  let cachedSettings = {
    injectCustomMenus: true,
    menuStyle: "single",
    gifFormat: "gif",
  };

  let activeObserver = null;
  let activeStopTimer = null;

  // Keep lightweight settings cached in memory for 0ms latency during right-click.
  function loadSettings() {
    if (!browser?.storage?.local) return;
    browser.storage.local
      .get(SETTINGS_KEY)
      .then((data) => {
        const s = data?.[SETTINGS_KEY] || {};
        cachedSettings = {
          injectCustomMenus: s.injectCustomMenus !== false,
          menuStyle: s.menuStyle === "submenu" ? "submenu" : "single",
          gifFormat: s.gifFormat === "mp4" ? "mp4" : "gif",
        };
      })
      .catch(() => {});
  }

  loadSettings();

  if (browser?.storage?.onChanged) {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[SETTINGS_KEY]) return;
      const next = changes[SETTINGS_KEY].newValue || {};
      cachedSettings = {
        injectCustomMenus: next.injectCustomMenus !== false,
        menuStyle: next.menuStyle === "submenu" ? "submenu" : "single",
        gifFormat: next.gifFormat === "mp4" ? "mp4" : "gif",
      };
    });
  }

  // ---------------------------------------------------------------------------
  // SVG Download Icon (pure DOM, zero innerHTML — AMO & CSP compliant)
  // ---------------------------------------------------------------------------
  function createDownloadSvg(size, strokeColor) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", strokeColor || "currentColor");
    svg.setAttribute("stroke-width", "2.1");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.style.display = "block";
    svg.style.flexShrink = "0";

    const shaft = document.createElementNS(ns, "path");
    shaft.setAttribute("d", "M12 4v11");
    const head = document.createElementNS(ns, "path");
    head.setAttribute("d", "M7.5 10.5L12 15l4.5-4.5");
    const tray = document.createElementNS(ns, "path");
    tray.setAttribute("d", "M5 19h14");
    svg.append(shaft, head, tray);
    return svg;
  }

  function createAudioSvg(size, strokeColor) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", strokeColor || "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.style.display = "block";
    svg.style.flexShrink = "0";

    const stem = document.createElementNS(ns, "path");
    stem.setAttribute("d", "M9 17.5V6.5l10-2v11");
    const c1 = document.createElementNS(ns, "circle");
    c1.setAttribute("cx", "6.5");
    c1.setAttribute("cy", "17.5");
    c1.setAttribute("r", "2.5");
    const c2 = document.createElementNS(ns, "circle");
    c2.setAttribute("cx", "16.5");
    c2.setAttribute("cy", "15.5");
    c2.setAttribute("r", "2.5");
    svg.append(stem, c1, c2);
    return svg;
  }

  // ---------------------------------------------------------------------------
  // Trigger Download & Close Host Custom Menu
  // ---------------------------------------------------------------------------
  function triggerDownload(resolved, mode, closeFn) {
    try {
      if (typeof closeFn === "function") closeFn();
    } catch {
      // ignore close errors
    }

    browser.runtime
      .sendMessage({
        type: "START_CONTENT_DOWNLOAD",
        url: resolved.url,
        pageUrl: resolved.pageUrl || location.href,
        mediaIndex: resolved.mediaIndex || 1,
        platform: resolved.platform || "",
        mode: mode === "audio" ? "audio" : mode === "gif" ? "gif" : "video",
      })
      .catch(() => {});
  }

  function dispatchEscape() {
    const ev = new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      keyCode: 27,
      which: 27,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(ev);
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.dispatchEvent(ev);
    }
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    // Do not reject opacity === 0 because many custom menus fade in 0 -> 1 on first frame.
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 40 && rect.height > 20;
  }

  function distanceToRect(x, y, rect) {
    const dx = Math.max(rect.left - x, 0, x - rect.right);
    const dy = Math.max(rect.top - y, 0, y - rect.bottom);
    return Math.hypot(dx, dy);
  }

  function getDesiredItems(resolved) {
    if (resolved?.isGif) {
      const gifMode = cachedSettings.gifFormat === "mp4" ? "video" : "gif";
      return [{ mode: gifMode, label: "Download GIF", hint: "" }];
    }
    if (cachedSettings.menuStyle === "submenu") {
      return [
        { mode: "video", label: "Download video", hint: "" },
        { mode: "audio", label: "Download audio", hint: "" },
      ];
    }
    return [{ mode: "video", label: "Download video", hint: "Shift = Audio" }];
  }

  function removeExistingInjected(container) {
    if (!container) return;
    const old = container.querySelectorAll(`[${MARK_ATTR}]`);
    for (const node of old) node.remove();
  }

  // ---------------------------------------------------------------------------
  // Adapter 1: YouTube (.ytp-contextmenu)
  // ---------------------------------------------------------------------------
  function isYouTubeMenuOpen(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    // YouTube fades .ytp-contextmenu from opacity 0 -> 1 on open, so do NOT reject opacity === 0.
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 40 && rect.height > 20;
  }

  function tryInjectYouTube(x, y, resolved) {
    const popups = Array.from(document.querySelectorAll(".ytp-contextmenu")).filter(isYouTubeMenuOpen);
    if (popups.length === 0) return false;

    popups.sort((a, b) => distanceToRect(x, y, a.getBoundingClientRect()) - distanceToRect(x, y, b.getBoundingClientRect()));
    const popup = popups[0];
    const panel = popup.querySelector(".ytp-panel");
    const panelMenu = popup.querySelector(".ytp-panel-menu");
    if (!panelMenu) return false;

    removeExistingInjected(panelMenu);

    const items = getDesiredItems(resolved);
    const firstExisting = panelMenu.querySelector(`.ytp-menuitem:not([${MARK_ATTR}])`);
    const itemHeight = firstExisting ? Math.round(firstExisting.getBoundingClientRect().height) || 40 : 40;

    const closeYouTubeMenu = () => {
      dispatchEscape();
      popup.style.display = "none";
    };

    const fragment = document.createDocumentFragment();
    for (const spec of items) {
      let row;
      let iconWrap;
      let labelEl;
      let contentEl;

      if (firstExisting) {
        // Clone an authentic YouTube menu item to preserve 100% of YouTube's table layout & styles.
        row = firstExisting.cloneNode(true);
        row.removeAttribute("aria-checked");
        iconWrap = row.querySelector(".ytp-menuitem-icon");
        labelEl = row.querySelector(".ytp-menuitem-label");
        contentEl = row.querySelector(".ytp-menuitem-content");
        if (iconWrap) iconWrap.textContent = "";
        if (contentEl) contentEl.textContent = "";
      } else {
        row = document.createElement("div");
        row.className = "ytp-menuitem";
        row.setAttribute("role", "menuitem");
        row.setAttribute("tabindex", "0");
        iconWrap = document.createElement("div");
        iconWrap.className = "ytp-menuitem-icon";
        labelEl = document.createElement("div");
        labelEl.className = "ytp-menuitem-label";
        contentEl = document.createElement("div");
        contentEl.className = "ytp-menuitem-content";
        row.append(iconWrap, labelEl, contentEl);
      }

      row.setAttribute(MARK_ATTR, spec.mode);
      if (spec.hint) {
        row.title = spec.hint;
      }

      if (iconWrap) {
        iconWrap.appendChild(spec.mode === "audio" ? createAudioSvg(24, "#ffffff") : createDownloadSvg(24, "#ffffff"));
      }
      if (labelEl) {
        labelEl.textContent = spec.label;
      }

      const activate = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const effectiveMode =
          spec.mode === "video" && cachedSettings.menuStyle !== "submenu" && ev.shiftKey ? "audio" : spec.mode;
        triggerDownload(resolved, effectiveMode, closeYouTubeMenu);
      };

      row.addEventListener("mousedown", (ev) => {
        ev.stopPropagation();
      });
      row.addEventListener("click", activate);
      row.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") activate(ev);
      });

      fragment.appendChild(row);
    }

    // Prepend right at the top of YouTube's context menu for instant 1-click reach.
    panelMenu.insertBefore(fragment, panelMenu.firstChild);

    // Measure actual table height after insertion so nothing clips or scrolls.
    panelMenu.style.height = "auto";
    const measuredMenuHeight = Math.ceil(panelMenu.getBoundingClientRect().height);
    const totalItems = panelMenu.querySelectorAll(".ytp-menuitem").length;
    const naturalHeight = Math.max(measuredMenuHeight, totalItems * itemHeight + 16);
    if (naturalHeight > 0) {
      const targetHeight = Math.min(naturalHeight, Math.max(200, window.innerHeight - 24));
      popup.style.height = `${targetHeight}px`;
      if (panel) panel.style.height = `${targetHeight}px`;
      panelMenu.style.height = `${targetHeight}px`;

      // Shift menu upward slightly if adding items pushed it past the bottom viewport edge.
      const rect = popup.getBoundingClientRect();
      if (rect.bottom > window.innerHeight - 8) {
        const currentTop = parseFloat(popup.style.top);
        if (!Number.isNaN(currentTop)) {
          const overflow = rect.bottom - (window.innerHeight - 8);
          popup.style.top = `${Math.max(8, Math.round(currentTop - overflow))}px`;
        }
      }
    }

    return true;
  }

  // ---------------------------------------------------------------------------
  // Adapter 2: X / Twitter (Video [role="menu"] AND single-item GIF popup)
  // ---------------------------------------------------------------------------
  function findXMenuTarget(x, y, addedNodes) {
    // 1. Standard X [role="menu"] or [data-testid="Dropdown"] near click
    const structuredMenus = Array.from(
      document.querySelectorAll('[role="menu"], [data-testid="Dropdown"]')
    ).filter((m) => {
      if (!isVisible(m)) return false;
      const item = m.querySelector(`[role="menuitem"]:not([${MARK_ATTR}]), [role="button"]:not([${MARK_ATTR}]), [tabindex="0"]:not([${MARK_ATTR}]), button:not([${MARK_ATTR}])`);
      if (!item || !isVisible(item)) return false;
      return distanceToRect(x, y, m.getBoundingClientRect()) < 300;
    });
    if (structuredMenus.length > 0) {
      structuredMenus.sort((a, b) => distanceToRect(x, y, a.getBoundingClientRect()) - distanceToRect(x, y, b.getBoundingClientRect()));
      const menu = structuredMenus[0];
      const sampleItem =
        menu.querySelector(`[role="menuitem"]:not([${MARK_ATTR}])`) ||
        menu.querySelector(`[role="button"]:not([${MARK_ATTR}])`) ||
        menu.querySelector(`[tabindex="0"]:not([${MARK_ATTR}])`) ||
        menu.querySelector(`button:not([${MARK_ATTR}])`);
      if (sampleItem && sampleItem.parentElement) {
        return { menu, sampleItem, container: sampleItem.parentElement };
      }
    }

    // 2. Standalone [role="menuitem"] near click (even without a [role="menu"] wrapper)
    const looseItems = Array.from(document.querySelectorAll(`[role="menuitem"]:not([${MARK_ATTR}])`)).filter((item) => {
      if (!isVisible(item)) return false;
      return distanceToRect(x, y, item.getBoundingClientRect()) < 260;
    });
    if (looseItems.length > 0) {
      looseItems.sort((a, b) => distanceToRect(x, y, a.getBoundingClientRect()) - distanceToRect(x, y, b.getBoundingClientRect()));
      const sampleItem = looseItems[0];
      if (sampleItem.parentElement) {
        return { menu: sampleItem.parentElement, sampleItem, container: sampleItem.parentElement };
      }
    }

    // 3. X's compact single-item GIF popup ("Copy GIF address" / localized) inside #layers, videoPlayer, or newly added nodes
    const searchPool = new Set();
    const layers = document.querySelector("#layers");
    if (layers) {
      for (const el of layers.querySelectorAll(`[role="button"]:not([${MARK_ATTR}]), button:not([${MARK_ATTR}]), [tabindex="0"]:not([${MARK_ATTR}])`)) {
        searchPool.add(el);
      }
    }
    for (const el of document.querySelectorAll(`[data-testid="videoPlayer"] [role="button"]:not([${MARK_ATTR}]), [data-testid="videoPlayer"] button:not([${MARK_ATTR}]), [data-testid="videoPlayer"] [tabindex="0"]:not([${MARK_ATTR}])`)) {
      searchPool.add(el);
    }
    if (Array.isArray(addedNodes)) {
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches?.(`[role="menuitem"], [role="button"], button, [tabindex="0"]`)) {
          searchPool.add(node);
        }
        for (const el of node.querySelectorAll?.(`[role="menuitem"]:not([${MARK_ATTR}]), [role="button"]:not([${MARK_ATTR}]), button:not([${MARK_ATTR}]), [tabindex="0"]:not([${MARK_ATTR}])`) || []) {
          searchPool.add(el);
        }
      }
    }

    const menuItemTextRe = /(copy|kopier|address|adresse|link|gif|video|embed|einbett)/i;
    const matchedPopups = Array.from(searchPool).filter((el) => {
      if (!isVisible(el)) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < 95 || rect.width > 420 || rect.height < 26 || rect.height > 76) return false;
      if (distanceToRect(x, y, rect) > 220) return false;
      const txt = (el.textContent || "").trim();
      if (txt.length < 6 || txt.length > 80) return false;
      // Inside #layers, any compact popup button near the right-click is the context menu;
      // inside videoPlayer, verify it looks like a context-menu action (not a player control).
      if (layers && layers.contains(el)) return true;
      return menuItemTextRe.test(txt);
    });

    if (matchedPopups.length > 0) {
      matchedPopups.sort((a, b) => distanceToRect(x, y, a.getBoundingClientRect()) - distanceToRect(x, y, b.getBoundingClientRect()));
      const sampleItem = matchedPopups[0];
      if (sampleItem.parentElement) {
        return { menu: sampleItem.parentElement, sampleItem, container: sampleItem.parentElement };
      }
    }

    return null;
  }

  function tryInjectX(x, y, resolved, addedNodes) {
    const found = findXMenuTarget(x, y, addedNodes);
    if (!found) return false;

    const { menu, sampleItem, container } = found;

    // If X's own menu mentions "GIF" (e.g. "Copy GIF address"), ensure GIF mode is active.
    const effectiveResolved =
      !resolved.isGif && /\bGIF\b/i.test((menu.textContent || "") + " " + (sampleItem.textContent || ""))
        ? { ...resolved, isGif: true }
        : resolved;

    removeExistingInjected(container);

    // Ensure vertical stacking if X rendered a single-item row/fixed-height wrapper for GIFs.
    const containerStyle = window.getComputedStyle(container);
    if (containerStyle.display === "flex" && containerStyle.flexDirection === "row") {
      container.style.flexDirection = "column";
      container.style.alignItems = "stretch";
    }
    if (container.style.height && /^\d+(\.\d+)?px$/.test(container.style.height.trim())) {
      container.style.height = "auto";
    }
    if (menu !== container && menu.style.height && /^\d+(\.\d+)?px$/.test(menu.style.height.trim())) {
      menu.style.height = "auto";
    }

    const sampleStyle = window.getComputedStyle(sampleItem);
    const textEl = findDeepestTextElement(sampleItem);
    const textStyle = textEl ? window.getComputedStyle(textEl) : sampleStyle;

    const closeXMenu = () => {
      dispatchEscape();
      const mask = document.querySelector('#layers [data-testid="mask"]');
      if (mask) mask.click();
    };

    const items = getDesiredItems(effectiveResolved);
    const fragment = document.createDocumentFragment();

    for (const spec of items) {
      const row = document.createElement("div");
      row.setAttribute("role", "menuitem");
      row.setAttribute("tabindex", "0");
      row.setAttribute(MARK_ATTR, spec.mode);
      row.style.display = "flex";
      row.style.alignItems = "center";
      row.style.gap = "12px";
      row.style.padding = sampleStyle.padding || "12px 16px";
      row.style.minHeight = sampleStyle.minHeight || "44px";
      row.style.cursor = "pointer";
      row.style.userSelect = "none";
      row.style.boxSizing = "border-box";
      row.style.color = textStyle.color || "inherit";
      row.style.fontFamily = textStyle.fontFamily || "inherit";
      row.style.fontSize = textStyle.fontSize || "15px";
      row.style.fontWeight = textStyle.fontWeight || "700";
      row.style.lineHeight = textStyle.lineHeight || "20px";
      row.style.transition = "background-color 0.15s ease";

      row.addEventListener("mouseenter", () => {
        row.style.backgroundColor = "rgba(128, 128, 128, 0.12)";
      });
      row.addEventListener("mouseleave", () => {
        row.style.backgroundColor = "transparent";
      });

      const icon = spec.mode === "audio" ? createAudioSvg(18, "currentColor") : createDownloadSvg(18, "currentColor");
      const label = document.createElement("span");
      label.textContent = spec.label;
      label.style.flex = "1";

      row.append(icon, label);

      if (spec.hint) {
        const hint = document.createElement("span");
        hint.textContent = spec.hint;
        hint.style.fontSize = "11px";
        hint.style.fontWeight = "500";
        hint.style.opacity = "0.6";
        row.appendChild(hint);
      }

      const activate = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const effectiveMode =
          spec.mode === "video" && !effectiveResolved.isGif && cachedSettings.menuStyle !== "submenu" && ev.shiftKey
            ? "audio"
            : spec.mode;
        triggerDownload(effectiveResolved, effectiveMode, closeXMenu);
      };

      row.addEventListener("mousedown", (ev) => {
        ev.stopPropagation();
      });
      row.addEventListener("click", activate);
      row.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") activate(ev);
      });

      fragment.appendChild(row);
    }

    container.insertBefore(fragment, container.firstChild);
    return true;
  }

  // ---------------------------------------------------------------------------
  // Adapter 3: Generic Auto-Detector (Twitch, Vimeo, TikTok, Kick, Video.js, JW, etc.)
  // ---------------------------------------------------------------------------
  const GENERIC_MENU_SELECTOR = [
    '[role="menu"]',
    '[data-testid="Dropdown"]',
    '[class*="contextmenu" i]',
    '[class*="context-menu" i]',
    '[class*="context_menu" i]',
    ".vjs-menu-content",
    ".jw-rightclick",
    ".jw-rightclick-list",
    ".plyr__menu__container",
  ].join(",");

  function isValidMenuBox(el, x, y) {
    if (!isVisible(el)) return false;
    if (el.closest("header, nav, footer, .ytp-contextmenu")) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 90 || rect.width > 480 || rect.height < 24 || rect.height > 640) return false;
    if (distanceToRect(x, y, rect) > 280) return false;
    return true;
  }

  function findGenericMenuCandidate(x, y, addedNodes) {
    const candidates = Array.from(document.querySelectorAll(GENERIC_MENU_SELECTOR)).filter((el) => {
      if (!isValidMenuBox(el, x, y)) return false;
      return Boolean(pickVerticalMenuItem(el));
    });

    // Fallback: inspect newly added floating popup nodes from MutationObserver
    // (handles obfuscated class names without role="menu" or "contextmenu" class)
    if (candidates.length === 0 && Array.isArray(addedNodes)) {
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        const boxes = [node, ...Array.from(node.querySelectorAll("div, ul, menu"))];
        for (const el of boxes) {
          if (!isValidMenuBox(el, x, y)) continue;
          const st = window.getComputedStyle(el);
          const isFloating = st.position === "fixed" || st.position === "absolute" || Number(st.zIndex) >= 10;
          if (!isFloating) continue;
          if (pickVerticalMenuItem(el)) {
            candidates.push(el);
          }
        }
      }
    }

    if (candidates.length === 0) return null;

    // Prefer innermost visible menu closest to the click coordinates.
    candidates.sort((a, b) => {
      if (a.contains(b)) return 1;
      if (b.contains(a)) return -1;
      return distanceToRect(x, y, a.getBoundingClientRect()) - distanceToRect(x, y, b.getBoundingClientRect());
    });
    return candidates[0];
  }

  function getNonEmptyTextNodes(root) {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.textContent && node.textContent.trim().length > 0) {
        out.push(node);
      }
    }
    return out;
  }

  function pickVerticalMenuItem(menu) {
    const menuRect = menu.getBoundingClientRect();
    const minRowWidth = Math.max(80, menuRect.width * 0.55);

    const isGoodVerticalRow = (el) => {
      if (!isVisible(el) || !el.parentElement) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < minRowWidth || rect.height < 22 || rect.height > 80) return false;
      const parentStyle = window.getComputedStyle(el.parentElement);
      if (parentStyle.display === "flex" && parentStyle.flexDirection === "row") return false;
      if (parentStyle.display === "inline-flex" && parentStyle.flexDirection === "row") return false;
      // Avoid grabbing complex control rows (toggles, sliders, segmented speed pills) as style sample
      if (el.querySelector('input, [role="switch"], [role="slider"]')) return false;
      const txt = (el.textContent || "").trim();
      if (txt.length < 2) return false;
      return true;
    };

    const pickCleanest = (matches) => {
      if (matches.length === 0) return null;
      // Prefer a simple 1-label row with at most 1 icon (e.g. "Link kopieren" instead of "Qualität | Automatisch >")
      const simple = matches.find(
        (el) =>
          el.parentElement.children.length >= 2 &&
          getNonEmptyTextNodes(el).length === 1 &&
          el.querySelectorAll("svg").length <= 1
      );
      if (simple) return simple;
      const multiSibling = matches.find((el) => el.parentElement.children.length >= 2);
      return multiSibling || matches[0];
    };

    const groups = [
      `[role="menuitem"]:not([${MARK_ATTR}])`,
      `li:not([${MARK_ATTR}])`,
      `button:not([${MARK_ATTR}])`,
      `a:not([${MARK_ATTR}])`,
    ];

    for (const sel of groups) {
      const matches = Array.from(menu.querySelectorAll(sel)).filter(isGoodVerticalRow);
      if (matches.length > 0) {
        return pickCleanest(matches);
      }
    }

    // Modern React / Styled-Components menus (e.g. TikTok) use plain clickable <div> rows
    // inside the vertical menu container instead of <li> / <button> / [role="menuitem"].
    const divRows = Array.from(menu.querySelectorAll(`div:not([${MARK_ATTR}])`)).filter((el) => {
      if (!isGoodVerticalRow(el)) return false;
      if (el.parentElement.children.length < 2) return false;
      const rect = el.getBoundingClientRect();
      if (rect.height > 64) return false;
      // Skip compound rows like playback-speed pill bars containing nested buttons
      if (el.querySelector("button")) return false;
      return window.getComputedStyle(el).cursor === "pointer";
    });
    if (divRows.length > 0) {
      // Pick the innermost row level (avoid wrappers that contain another matching divRow)
      const leafRows = divRows.filter((el) => !divRows.some((other) => other !== el && el.contains(other)));
      return pickCleanest(leafRows.length > 0 ? leafRows : divRows);
    }

    // Fallback: relax the control-row filter if all rows contain inputs/switches
    for (const sel of groups) {
      const matches = Array.from(menu.querySelectorAll(sel)).filter((el) => {
        if (!isVisible(el) || !el.parentElement) return false;
        const rect = el.getBoundingClientRect();
        return rect.width >= minRowWidth && rect.height >= 22 && rect.height <= 80;
      });
      if (matches.length > 0) return matches[0];
    }

    return null;
  }

  function cloneNativeMenuRow(sampleItem, spec) {
    const sampleTextNodes = getNonEmptyTextNodes(sampleItem);
    const sampleSvgs = sampleItem.querySelectorAll("svg");
    if (sampleTextNodes.length !== 1 || sampleSvgs.length > 1) {
      return null;
    }

    const row = sampleItem.cloneNode(true);
    row.removeAttribute("id");
    row.removeAttribute("href");
    row.removeAttribute("data-e2e");
    row.setAttribute("role", "menuitem");
    row.setAttribute("tabindex", "0");
    row.setAttribute(MARK_ATTR, spec.mode);
    if (spec.hint) {
      row.title = spec.hint;
    }

    // Replace the cloned label text node in-place, preserving every site class & font style.
    const clonedTextNodes = getNonEmptyTextNodes(row);
    if (clonedTextNodes.length !== 1) return null;
    clonedTextNodes[0].textContent = spec.label;

    // Replace the cloned SVG icon in-place using the exact rendered dimensions of the original icon.
    const origSvg = sampleSvgs[0];
    const clonedSvg = row.querySelector("svg");
    if (origSvg && clonedSvg) {
      const svgRect = origSvg.getBoundingClientRect();
      const iconSize = Math.round(Math.max(svgRect.width, svgRect.height)) || 20;
      const newSvg =
        spec.mode === "audio"
          ? createAudioSvg(iconSize, "currentColor")
          : createDownloadSvg(iconSize, "currentColor");
      const origClass = clonedSvg.getAttribute("class");
      if (origClass) newSvg.setAttribute("class", origClass);
      const origColor = window.getComputedStyle(origSvg).color;
      if (origColor) newSvg.style.color = origColor;
      clonedSvg.replaceWith(newSvg);
    }

    return row;
  }

  function autoFitPopupGeometry(menu, container) {
    // Ensure vertical stacking if a 1-item popup used a horizontal flex row.
    const cStyle = window.getComputedStyle(container);
    if (cStyle.display === "flex" && cStyle.flexDirection === "row") {
      container.style.flexDirection = "column";
      container.style.alignItems = "stretch";
    }

    // Expand any fixed inline pixel heights if our added item causes overflow/clipping.
    for (const el of [container, menu, menu?.parentElement]) {
      if (!el || el === document.body || el === document.documentElement) continue;
      if (el.style.height && /^\d+(\.\d+)?px$/.test(el.style.height.trim()) && el.scrollHeight > el.clientHeight + 2) {
        const capped = Math.min(el.scrollHeight, Math.max(200, window.innerHeight - 24));
        el.style.height = `${capped}px`;
      }
    }

    // Keep popup inside bottom edge of viewport.
    const rect = menu.getBoundingClientRect();
    if (rect.bottom > window.innerHeight - 8) {
      const currentTop = parseFloat(menu.style.top);
      if (!Number.isNaN(currentTop)) {
        const overflow = rect.bottom - (window.innerHeight - 8);
        menu.style.top = `${Math.max(8, Math.round(currentTop - overflow))}px`;
      }
    }
  }

  function tryInjectGeneric(x, y, resolved, addedNodes) {
    const menu = findGenericMenuCandidate(x, y, addedNodes);
    if (!menu) return false;

    const sampleItem = pickVerticalMenuItem(menu);
    if (!sampleItem || !sampleItem.parentElement) return false;
    const container = sampleItem.parentElement;

    const effectiveResolved =
      !resolved.isGif && /\bGIF\b/i.test(menu.textContent || "")
        ? { ...resolved, isGif: true }
        : resolved;

    removeExistingInjected(container);

    const sampleStyle = window.getComputedStyle(sampleItem);
    const textEl = findDeepestTextElement(sampleItem);
    const textStyle = textEl ? window.getComputedStyle(textEl) : sampleStyle;
    const tagName = sampleItem.tagName === "LI" ? "li" : "div";

    const closeGenericMenu = () => {
      dispatchEscape();
      // Gently click body if menu didn't dismiss on Escape
      setTimeout(() => {
        if (isVisible(menu)) {
          document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 0, clientY: 0 }));
          document.body.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 0, clientY: 0 }));
        }
      }, 20);
    };

    const items = getDesiredItems(effectiveResolved);
    const fragment = document.createDocumentFragment();

    for (const spec of items) {
      let row = cloneNativeMenuRow(sampleItem, spec);

      if (!row) {
        row = document.createElement(tagName);
        row.setAttribute("role", "menuitem");
        row.setAttribute("tabindex", "0");
        row.setAttribute(MARK_ATTR, spec.mode);
        if (spec.hint) row.title = spec.hint;
        row.style.display = "flex";
        row.style.alignItems = "center";
        row.style.gap = "12px";
        row.style.listStyle = "none";
        row.style.padding = sampleStyle.padding && sampleStyle.padding !== "0px" ? sampleStyle.padding : "10px 16px";
        row.style.minHeight = sampleStyle.minHeight && sampleStyle.minHeight !== "0px" ? sampleStyle.minHeight : "38px";
        row.style.cursor = "pointer";
        row.style.userSelect = "none";
        row.style.boxSizing = "border-box";
        row.style.color = textStyle.color || "inherit";
        row.style.fontFamily = textStyle.fontFamily || "inherit";
        row.style.fontSize = textStyle.fontSize || "14px";
        row.style.fontWeight = textStyle.fontWeight || "500";
        row.style.lineHeight = textStyle.lineHeight || "20px";
        row.style.whiteSpace = "nowrap";
        row.style.transition = "background-color 0.12s ease";

        row.addEventListener("mouseenter", () => {
          row.style.backgroundColor = "rgba(128, 128, 128, 0.16)";
        });
        row.addEventListener("mouseleave", () => {
          row.style.backgroundColor = "transparent";
        });

        const icon = spec.mode === "audio" ? createAudioSvg(18, "currentColor") : createDownloadSvg(18, "currentColor");
        const label = document.createElement("span");
        label.textContent = spec.label;
        label.style.flex = "1";
        row.append(icon, label);
      }

      const activate = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const effectiveMode =
          spec.mode === "video" && !effectiveResolved.isGif && cachedSettings.menuStyle !== "submenu" && ev.shiftKey
            ? "audio"
            : spec.mode;
        triggerDownload(effectiveResolved, effectiveMode, closeGenericMenu);
      };

      row.addEventListener("mousedown", (ev) => {
        ev.stopPropagation();
      });
      row.addEventListener("click", activate);
      row.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") activate(ev);
      });

      fragment.appendChild(row);
    }

    container.insertBefore(fragment, container.firstChild);
    autoFitPopupGeometry(menu, container);
    return true;
  }

  function findDeepestTextElement(root) {
    if (!root) return null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.textContent && node.textContent.trim().length > 0 && node.parentElement) {
        return node.parentElement;
      }
    }
    return root;
  }

  // ---------------------------------------------------------------------------
  // Dispatcher & Short-Lived Observer
  // ---------------------------------------------------------------------------
  function stopActiveWatch() {
    if (activeObserver) {
      activeObserver.disconnect();
      activeObserver = null;
    }
    if (activeStopTimer) {
      clearTimeout(activeStopTimer);
      activeStopTimer = null;
    }
  }

  function attemptInjection(x, y, resolved, addedNodes) {
    const host = location.hostname.toLowerCase();
    if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be") {
      return tryInjectYouTube(x, y, resolved);
    }
    if (host === "x.com" || host.endsWith(".x.com") || host === "twitter.com" || host.endsWith(".twitter.com")) {
      if (tryInjectX(x, y, resolved, addedNodes)) return true;
    }
    return tryInjectGeneric(x, y, resolved, addedNodes);
  }

  function watchForCustomMenu(x, y, resolved) {
    stopActiveWatch();

    // Immediate attempt (some players show their menu synchronously inside contextmenu)
    if (attemptInjection(x, y, resolved, null)) {
      return;
    }

    const targetRoot = document.body || document.documentElement;
    if (!targetRoot) return;

    activeObserver = new MutationObserver((mutations) => {
      const addedNodes = [];
      for (const m of mutations) {
        if (m.addedNodes && m.addedNodes.length > 0) {
          for (const n of m.addedNodes) {
            if (n instanceof Element) addedNodes.push(n);
          }
        }
      }
      if (attemptInjection(x, y, resolved, addedNodes)) {
        stopActiveWatch();
      }
    });

    activeObserver.observe(targetRoot, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class", "hidden", "aria-hidden"],
    });

    // Also try once on the next animation frame in case visibility updated without attribute mutation
    requestAnimationFrame(() => {
      if (activeObserver && attemptInjection(x, y, resolved, null)) {
        stopActiveWatch();
      }
    });

    activeStopTimer = setTimeout(stopActiveWatch, OBSERVER_WINDOW_MS);
  }

  // Listen in capture phase so we ALWAYS see the right-click even if a player calls stopPropagation().
  // Then check event.defaultPrevented in a microtask after synchronous site handlers have executed.
  window.addEventListener(
    "contextmenu",
    (event) => {
      if (!cachedSettings.injectCustomMenus) return;
      if (typeof globalThis.__rcdlResolveAtEvent !== "function") return;

      // Ignore right-clicks inside our own injected items
      if (event.target?.closest?.(`[${MARK_ATTR}]`)) return;

      let resolved;
      try {
        resolved = globalThis.__rcdlResolveAtEvent(event);
      } catch {
        return;
      }

      if (!resolved || !resolved.matched || !resolved.url) return;

      const clickX = event.clientX;
      const clickY = event.clientY;

      // Wait until all synchronous contextmenu handlers finish so event.defaultPrevented is final.
      setTimeout(() => {
        if (event.defaultPrevented) {
          watchForCustomMenu(clickX, clickY, resolved);
        }
      }, 0);
    },
    { capture: true }
  );
})();
