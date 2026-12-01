/* Light / dark theme (see DESIGN.md › Dark mode). Dash loads every file in assets/ automatically.

   - The theme lives on <html data-theme="dark">; light (no attribute) is the default. The choice is
     saved in localStorage and applied by a tiny script in app.py's index_string before first paint.
   - The Light | Dark buttons in the top bar carry data-theme-set; clicks are handled here.
   - Charts are built on the server with the light tokens only. In dark mode every figure is
     recoloured in the browser just before Plotly draws it, through window.SBA_THEME (from
     theme.dark_spec()): exact token swaps, whole colour scales swapped for their dark twins, and
     colours sampled from the risk scale (risk_colors) re-sampled from the dark risk scale.
     dcc.Graph calls the global Plotly.react / Plotly.newPlot on every render, so wrapping those two
     functions covers every chart without touching page code. Switching theme redraws each graph
     from the figure it was last given. */
(function () {
  "use strict";

  var KEY = "sba-theme";
  var SPEC = window.SBA_THEME || { tokens: {}, scales: [] };
  var root = document.documentElement;

  function isDark() { return root.getAttribute("data-theme") === "dark"; }

  // ---- colour helpers ----------------------------------------------------------------
  function parse(c) {
    if (typeof c !== "string") return null;
    var s = c.trim().toLowerCase();
    if (s[0] === "#") {
      var h = s.slice(1);
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      if (!/^[0-9a-f]{6}$/.test(h)) return null;
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
    }
    var m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
    if (m) return [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]];
    if (s === "white") return [255, 255, 255, 1];
    return null;
  }
  function hex(rgb) {
    return "#" + rgb.slice(0, 3).map(function (v) {
      return Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");
    }).join("").toUpperCase();
  }
  function out(rgb, alpha) {
    if (alpha >= 1) return hex(rgb);
    return "rgba(" + rgb.slice(0, 3).map(Math.round).join(",") + "," + alpha + ")";
  }
  function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }

  var TOK = {};
  Object.keys(SPEC.tokens).forEach(function (k) { TOK[k.toUpperCase()] = parse(SPEC.tokens[k]); });
  var SCALES = SPEC.scales.map(function (p) {
    return {
      light: p.light.map(function (s) { return [s[0], parse(s[1])]; }),
      dark: p.dark.map(function (s) { return [s[0], s[1]]; }),
      darkRgb: p.dark.map(function (s) { return [s[0], parse(s[1])]; }),
    };
  });

  function sample(stops, t) {
    for (var i = 1; i < stops.length; i++) {
      if (t <= stops[i][0] || i === stops.length - 1) {
        var a = stops[i - 1], b = stops[i];
        var u = b[0] === a[0] ? 0 : Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0])));
        return [0, 1, 2].map(function (k) { return a[1][k] + (b[1][k] - a[1][k]) * u; });
      }
    }
    return stops[0][1];
  }
  // A colour sampled from the light risk scale (risk_colors): find where it sits on the scale and
  // take the same position on the dark one. Returns null when the colour is not on the scale.
  function resampleRisk(rgb) {
    var sc = SCALES[0];
    if (!sc) return null;
    var best = null;
    for (var i = 1; i < sc.light.length; i++) {
      var a = sc.light[i - 1][1], b = sc.light[i][1];
      var d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      var len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1;
      var u = Math.max(0, Math.min(1, ((rgb[0] - a[0]) * d[0] + (rgb[1] - a[1]) * d[1] + (rgb[2] - a[2]) * d[2]) / len2));
      var p = [a[0] + d[0] * u, a[1] + d[1] * u, a[2] + d[2] * u];
      var e = dist(p, rgb);
      if (!best || e < best.e) best = { e: e, t: sc.light[i - 1][0] + (sc.light[i][0] - sc.light[i - 1][0]) * u };
    }
    return best && best.e <= 2.5 ? sample(sc.darkRgb, best.t) : null;
  }

  // light colour -> dark colour. `text`: the colour is a font colour, where white stays white
  // (white text only ever sits on dark fills); elsewhere white is the card surface.
  function mapColor(c, text) {
    var p = parse(c);
    if (!p) return c;
    var key = hex(p);
    if (text && key === "#FFFFFF") return c;
    var t = TOK[key];
    if (t) return out(t, p[3]);
    var r = resampleRisk(p);
    return r ? out(r, p[3]) : c;
  }
  function sameScale(cs, light) {
    if (cs.length !== light.length) return false;
    for (var i = 0; i < cs.length; i++) {
      var p = Array.isArray(cs[i]) && parse(cs[i][1]);
      if (!p || Math.abs(cs[i][0] - light[i][0]) > 1e-6 || dist(p, light[i][1]) > 2.5) return false;
    }
    return true;
  }
  function mapScale(cs) {
    if (!Array.isArray(cs)) return cs; // a named Plotly scale
    for (var i = 0; i < SCALES.length; i++) {
      if (sameScale(cs, SCALES[i].light)) return SCALES[i].dark.map(function (s) { return s.slice(); });
    }
    return cs.map(function (s) { return Array.isArray(s) ? [s[0], mapColor(s[1], false)] : s; });
  }

  var COLOR_KEY = /colors?$|colorway$/i;   // color, colors, bgcolor, fillcolor, linecolor, landcolor, colorway…
  var FONT_KEY = /font$/i;       // font, textfont, tickfont, insidetextfont, …
  var INLINE = /(color\s*:\s*)(#[0-9a-f]{3,6}\b|rgba?\([^)]*\))/gi;

  // Deep copy of a figure part with every colour mapped; numbers and typed arrays are shared.
  function walk(v, key, text) {
    if (v == null || typeof v !== "object") {
      if (typeof v === "string") {
        if (key && COLOR_KEY.test(key)) return mapColor(v, text);
        if (key === "text" && v.indexOf("color") >= 0) {
          return v.replace(INLINE, function (m, pre, col) { return pre + mapColor(col, true); });
        }
      }
      return v;
    }
    if (ArrayBuffer.isView(v)) return v;
    if (Array.isArray(v)) {
      if (key === "colorscale") return mapScale(v);
      if (!v.length || typeof v[0] === "number") return v;
      var colors = key && COLOR_KEY.test(key);
      return v.map(function (x) { return colors && typeof x === "string" ? mapColor(x, text) : walk(x, null, text); });
    }
    if ("bdata" in v && "dtype" in v) return v; // Dash's base64-encoded numeric arrays
    var o = {};
    Object.keys(v).forEach(function (k) { o[k] = walk(v[k], k, text || FONT_KEY.test(k)); });
    return o;
  }
  function darkLayout(layout) {
    var l = walk(layout || {}, "layout", false);
    // Charts are transparent over the card. Plotly falls back to white for the outline under spike
    // lines when the background is transparent, so give dark figures the card colour itself.
    var paper = parse(l.paper_bgcolor);
    if (!paper || paper[3] === 0) l.paper_bgcolor = SPEC.tokens["#FFFFFF"] || "#161A20";
    l.modebar = Object.assign({ bgcolor: "rgba(0,0,0,0)", color: SPEC.tokens["#646B78"] || "#8F98A5",
                                activecolor: SPEC.tokens["#0E1116"] || "#E8EAEE" }, l.modebar || {});
    return l;
  }
  // Plotly.react / newPlot take either (gd, data, layout, config) or (gd, {data, layout, config, frames})
  function themed(args) {
    if (!isDark()) return args;
    var a = args.slice();
    if (a.length === 2 && a[1] && !Array.isArray(a[1]) && typeof a[1] === "object") {
      a[1] = Object.assign({}, a[1], { data: walk(a[1].data || [], "data", false), layout: darkLayout(a[1].layout) });
    } else {
      a[1] = walk(a[1] || [], "data", false);
      a[2] = darkLayout(a[2]);
    }
    return a;
  }

  // ---- wrap Plotly (it is loaded lazily by dcc.Graph, after this file) ------------------
  var orig = {};
  function wrap(P) {
    if (!P || P.__sbaThemed) return;
    ["react", "newPlot"].forEach(function (fn) {
      if (typeof P[fn] !== "function") return;
      orig[fn] = P[fn];
      P[fn] = function () {
        var args = Array.prototype.slice.call(arguments);
        if (args[0] && args[0].nodeType === 1) args[0].__sbaFig = args.slice(1); // the light figure, for re-theming
        return orig[fn].apply(this, themed(args));
      };
    });
    P.__sbaThemed = true;
  }
  if (window.Plotly) wrap(window.Plotly);
  else {
    var held;
    try {
      Object.defineProperty(window, "Plotly", {
        configurable: true, enumerable: true,
        get: function () { return held; },
        set: function (v) { held = v; wrap(v); },
      });
    } catch (e) { /* fall back to wrapping on first theme switch */ }
  }

  function redrawAll() {
    if (!window.Plotly) return;
    wrap(window.Plotly);
    document.querySelectorAll(".js-plotly-plot").forEach(function (gd) {
      if (!gd.__sbaFig || !orig.react) return;
      orig.react.apply(window.Plotly, themed([gd].concat(gd.__sbaFig)));
    });
  }

  // ---- the switch -----------------------------------------------------------------------
  function syncButtons() {
    var dark = isDark();
    document.querySelectorAll("[data-theme-set]").forEach(function (b) {
      b.setAttribute("aria-pressed", String((b.getAttribute("data-theme-set") === "dark") === dark));
    });
  }
  function setTheme(t) {
    var dark = t === "dark";
    if (dark === isDark()) return;
    if (dark) root.setAttribute("data-theme", "dark");
    else root.removeAttribute("data-theme");
    try { localStorage.setItem(KEY, dark ? "dark" : "light"); } catch (e) { /* private mode: not saved */ }
    syncButtons();
    redrawAll();
  }
  window.sbaTheme = { set: setTheme, isDark: isDark, mapColor: mapColor };

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-theme-set]");
    if (b) setTheme(b.getAttribute("data-theme-set"));
  });
  // the buttons render after this file runs: set their pressed state once they exist
  new MutationObserver(function (_, obs) {
    if (document.querySelector("[data-theme-set]")) { syncButtons(); obs.disconnect(); }
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
