"use strict";

(() => {
  const root = document.documentElement;
  const key = "wealth-guide-theme.v1";
  function syncTheme() {
    let mode;
    try { mode = localStorage.getItem(key); } catch {}
    const dark = mode === "dark" || (!mode && matchMedia("(prefers-color-scheme: dark)").matches);
    root.dataset.theme = dark ? "dark" : "light";
    const color = document.querySelector('meta[name="theme-color"]') || document.createElement("meta");
    color.name = "theme-color";
    color.content = dark ? "#000000" : "#f5f5f7";
    if (!color.isConnected) document.head.append(color);
  }
  syncTheme();
  window.addEventListener("pageshow", syncTheme);

  const get = selector => document.querySelector(selector);
  function button(label, className, action) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = className;
    el.textContent = label;
    el.addEventListener("click", action);
    return el;
  }

  function modal(name, label) {
    const el = document.createElement("dialog");
    el.className = "wm-dialog " + name;
    el.setAttribute("aria-label", label);
    document.body.append(el);
    el.onclick = e => {
      if (e.target === el) el.close();
    };
    return el;
  }

  function navigation(calc) {
    const menu = modal("wm-index", "阅读目录");
    const content = document.createElement("div");
    const close = button("完成", "wm-done", () => menu.close());
    const title = document.createElement("strong");
    title.textContent = calc ? "测算与回测" : "目录";
    const head = document.createElement("div");
    head.className = "wm-dialog-head";
    head.append(title, close);
    content.append(head);
    menu.append(content);
    const visited = new Set();
    const link = (href, label) => {
      if (visited.has(href) || !label) return;
      visited.add(href);
      const a = document.createElement("a");
      a.href = href;
      a.textContent = label;
      a.onclick = () => {
        menu.close();
        if (calc && href.startsWith("#")) window.scrollTo(0, 0);
      };
      content.append(a);
    };

    const other = [];
    document.querySelectorAll(".top-nav a,.topnav a,.sitenav a,.tabs a").forEach(a => {
      const href = a.getAttribute("href");
      if (!href || href.includes("#tab-more")) return;
      const label = a.textContent.trim();
      if (href.startsWith("#")) link(href, label);
      else if (a.href !== location.href.split("#")[0]) other.push([href, label]);
    });
    if (calc) {
      const search = button("检索模块", "wm-search", () => {
        menu.close();
        get(".v2-cmd-trigger")?.click();
      });
      search.hidden = !get(".v2-cmd-trigger");
      content.append(search);
      document.addEventListener("DOMContentLoaded", () => {
        search.hidden = !get(".v2-cmd-trigger");
      }, { once: true });
      const updateTitle = () => {
        const active = get(".tabs [aria-current=page]");
        if (active) get(".wm-back-title").textContent = "两融 · " + active.textContent.trim();
      };
      updateTitle();
      window.addEventListener("hashchange", updateTitle);
    } else {
      document.querySelectorAll("main section > h2,body > .wrap section > h2").forEach((h, i) => {
        const parent = h.parentElement;
        parent.id ||= "chapter-" + i;
        const label = h.cloneNode(true);
        label.querySelectorAll("button, a").forEach(node => node.remove());
        link("#" + parent.id, label.textContent.trim().replace(/\s+/g, " "));
      });
    }
    for (const item of other) link(...item);
    content.append(button("回到顶部", "wm-top", () => {
      menu.close();
      window.scrollTo(0, 0);
    }));
    const theme = button("", "wm-theme", () => {
      const mode = root.dataset.theme === "dark" ? "light" : "dark";
      try { localStorage.setItem(key, mode); } catch {}
      syncTheme();
      menu.close();
    });
    content.append(theme);
    if (calc) {
      const moveModes = () => {
        const modes = get("#ambient-mode-group");
        if (modes && !menu.contains(modes)) content.append(modes);
      };
      moveModes();
      window.addEventListener("load", moveModes, { once: true });
    }
    get(".wm-contents").onclick = () => {
      theme.textContent = root.dataset.theme === "dark" ? "切换浅色模式" : "切换深色模式";
      menu.showModal();
      menu.scrollTop = 0;
    };
  }

  // The original SVG remains the source for interactive charts and their tooltips.
  function charts() {
    const viewer = modal("wm-viewer", "横屏查看图表");
    const panel = document.createElement("div");
    panel.className = "wm-viewer-panel";
    const head = document.createElement("div");
    head.className = "wm-dialog-head";
    const title = document.createElement("strong");
    head.append(title, button("完成", "wm-done", () => viewer.close()));
    const stage = document.createElement("div");
    stage.className = "wm-plot";
    const hud = document.createElement("div");
    hud.className = "wm-readout";
    panel.append(head, stage, hud);
    viewer.append(panel);
    let host, spacer, hit;
    const redraw = () => window.dispatchEvent(new Event("wm-resize-chart"));
    function scrub(event) {
      if (!event.isTrusted || !host || hud.hidden) return;
      const svg = host.querySelector("svg");
      const matrix = svg?.getScreenCTM();
      if (!matrix) return;
      const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      const box = svg.viewBox.baseVal;
      const rect = svg.getBoundingClientRect();
      const review = document.body.dataset.reader === "review";
      const zones = svg.querySelectorAll('rect[fill="transparent"]');
      const target = zones.length > 1
        ? Array.from(zones).find(r => r.isPointInFill(pt))
        : (zones[0] || host);
      if (target !== hit) {
        hit?.dispatchEvent(new PointerEvent("pointerleave"));
        hit = target;
        hit?.dispatchEvent(new PointerEvent("pointerenter"));
      }
      // The calculator reads local pixels. Review graphs convert from the screen rectangle.
      hit?.dispatchEvent(new PointerEvent("pointermove", {
        bubbles: true, clientX: rect.left + pt.x * (review ? rect.width / box.width : 1),
        clientY: rect.top + pt.y * (review ? rect.height / box.height : 1),
      }));
      const tip = host.querySelector(".tip");
      hud.textContent = tip?.offsetHeight ? tip.innerText.trim().replace(/\s*\n\s*/g, " · ") : "在图上滑动查看读数";
    }
    stage.onpointerdown = e => { stage.setPointerCapture(e.pointerId); scrub(e); };
    stage.onpointermove = scrub;
    viewer.onclose = () => {
      hit?.dispatchEvent(new PointerEvent("pointerleave"));
      spacer.replaceWith(host);
      if (!hud.hidden) redraw();
      host = spacer = hit = null;
    };
    window.addEventListener("resize", () => {
      if (viewer.open && !hud.hidden) requestAnimationFrame(redraw);
    });
    for (const chart of document.querySelectorAll(".chart,main svg[viewBox]")) {
      if (chart.matches("svg") && chart.closest(".chart,button,a,.help-tip")) continue;
      const dynamic = chart.matches(".chart");
      const zoom = () => {
        const svg = dynamic ? chart.querySelector("svg") : chart;
        if (!svg || host) return;
        host = chart;
        spacer = document.createElement("div");
        spacer.style.height = chart.getBoundingClientRect().height + "px";
        title.textContent = svg.getAttribute("aria-label") || chart.previousElementSibling?.closest(".chart-t")?.textContent || "图表";
        hud.hidden = !dynamic || !host.querySelector(".tip");
        hud.textContent = hud.hidden ? "" : "在图上滑动查看读数";
        chart.replaceWith(spacer);
        stage.append(chart);
        viewer.showModal();
        if (dynamic) redraw();
      };
      chart.after(button("横屏全屏", "wm-expand", zoom));
      if (!dynamic) {
        chart.classList.add("wm-svg-tap");
        chart.addEventListener("click", zoom);
      }
    }
  }

  // The parser can paint the bar before the article or deferred glossary has arrived.
  const queueContents = event => {
    const trigger = event.target.closest?.(".wm-contents");
    if (!trigger) return;
    trigger.setAttribute("aria-busy", "true");
    trigger.textContent = "载入中";
  };
  function prepareContents() {
    document.removeEventListener("click", queueContents);
    navigation(document.body.dataset.reader === "calculator");
    const pending = get('.wm-contents[aria-busy="true"]');
    if (pending) {
      pending.removeAttribute("aria-busy");
      pending.textContent = "目录";
      pending.click();
    }
  }
  if (document.readyState === "loading") {
    document.addEventListener("click", queueContents);
    document.addEventListener("readystatechange", prepareContents, { once: true });
  } else {
    prepareContents();
  }

  document.addEventListener("DOMContentLoaded", () => {
    syncTheme();
    charts();
    for (const t of document.querySelectorAll("table")) {
      if (t.closest(".wm-table-scroll")) continue;
      const box = document.createElement("div");
      box.className = "wm-table-scroll";
      box.tabIndex = 0;
      box.setAttribute("aria-label", "表格，可左右滑动");
      t.replaceWith(box);
      box.append(t);
    }
  });
})();
