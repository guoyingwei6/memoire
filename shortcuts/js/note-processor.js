(function () {
  'use strict';

  var MONO_FONT_RE = /(mono|menlo|courier|consolas)/i;
  var BOLD_RE = /(\bbold(er)?\b|semibold|demibold|heavy|black|extrabold|emphasized|\b[6-9]00\b)/i;
  var FONT_BOLD_RE = /(bold|semibold|demibold|heavy|black|extrabold|emphasized)/i;
  var ITALIC_RE = /(\bitalic\b|\boblique\b)/i;
  var FONT_ITALIC_RE = /(italic|oblique)/i;
  var STRIKE_RE = /line-through/i;
  var UNCHECKED_LIST_RE = /(circle|hollow|\\25cb|\\25ef|\u25cb|\u25ef|\u25a1|\u2610|unchecked)/i;
  var CHECKED_LIST_RE = /([\u2713\u2714\u2611]|\\2713|\\2714|\\2611|check)/i;
  var IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|heic|heif|bmp|tiff?|avif)(\?.*)?$/i;
  var DATA_IMAGE_RE = /data:image\//i;
  var SKIP_TAGS = {
    STYLE: true,
    SCRIPT: true,
    META: true,
    LINK: true,
    TITLE: true,
    NOSCRIPT: true,
    HEAD: true
  };
  var BLOCK_TAGS = {
    P: true,
    DIV: true,
    PRE: true,
    UL: true,
    OL: true,
    BLOCKQUOTE: true,
    TABLE: true,
    HR: true,
    H1: true,
    H2: true,
    H3: true,
    H4: true,
    H5: true,
    H6: true,
    SECTION: true,
    ARTICLE: true,
    MAIN: true,
    HEADER: true,
    FOOTER: true,
    FIGURE: true
  };
  var HEADING_TAGS = {
    H1: 1,
    H2: 2,
    H3: 3,
    H4: 4,
    H5: 5,
    H6: 6
  };

  function writeOutput(obj) {
    var el = document.getElementById('out');
    if (el) {
      el.textContent = JSON.stringify(obj);
    }
  }

  function base64ToUtf8(b64) {
    if (!b64) return '';
    var clean = String(b64).replace(/\s+/g, '');
    if (!clean) return '';
    var bin = atob(clean);
    var len = bin.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  function utf8ToBase64(str) {
    var bytes = new TextEncoder().encode(String(str));
    var chunkSize = 8192;
    var parts = [];
    for (var i = 0; i < bytes.length; i += chunkSize) {
      var end = Math.min(i + chunkSize, bytes.length);
      var chunk = '';
      for (var j = i; j < end; j += 1) {
        chunk += String.fromCharCode(bytes[j]);
      }
      parts.push(chunk);
    }
    return btoa(parts.join(''));
  }

  function getAttr(el, name) {
    if (!el || el.nodeType !== 1 || typeof el.getAttribute !== 'function') return '';
    var val = el.getAttribute(name);
    return val == null ? '' : String(val);
  }

  function getTag(node) {
    return node && node.nodeType === 1 && node.tagName ? String(node.tagName).toUpperCase() : '';
  }

  function getClasses(el) {
    var raw = getAttr(el, 'class').trim();
    return raw ? raw.split(/\s+/) : [];
  }

  function getChildList(node) {
    var list = node && node.childNodes ? node.childNodes : [];
    var out = [];
    for (var i = 0; i < list.length; i += 1) {
      out.push(list[i]);
    }
    return out;
  }

  function parseFontSizePx(val) {
    if (!val) return null;
    var pxMatch = String(val).match(/(\d+(?:\.\d+)?)\s*px/i);
    if (pxMatch) return parseFloat(pxMatch[1]);
    var ptMatch = String(val).match(/(\d+(?:\.\d+)?)\s*pt/i);
    if (ptMatch) return parseFloat(ptMatch[1]) * (4 / 3);
    return null;
  }

  function parseDeclarations(declText) {
    var style = {};
    if (!declText) return style;
    var re = /([a-z-]+)\s*:\s*([^;]+)/gi;
    var m;
    while ((m = re.exec(declText)) !== null) {
      var prop = m[1].toLowerCase().trim();
      var val = m[2].trim();
      if (!val) continue;

      if (prop === 'font') {
        var sizeMatch = val.match(/(\d+(?:\.\d+)?)\s*(px|pt)(?:\s*\/\s*[^\s]+)?\s+([\s\S]+)$/i);
        if (sizeMatch) {
          var prefix = val.slice(0, sizeMatch.index);
          style.fontSize = sizeMatch[2].toLowerCase() === 'pt'
            ? parseFloat(sizeMatch[1]) * (4 / 3)
            : parseFloat(sizeMatch[1]);
          style.fontFamily = sizeMatch[3].trim();
          if (BOLD_RE.test(prefix) || FONT_BOLD_RE.test(style.fontFamily)) {
            style.bold = true;
          } else if (/\bnormal\b|\b[1-5]00\b/i.test(prefix)) {
            style.bold = false;
          }
          if (ITALIC_RE.test(prefix) || FONT_ITALIC_RE.test(style.fontFamily)) {
            style.italic = true;
          } else if (/\bnormal\b/i.test(prefix)) {
            style.italic = false;
          }
        } else {
          if (FONT_BOLD_RE.test(val) || BOLD_RE.test(val)) style.bold = true;
          if (FONT_ITALIC_RE.test(val) || ITALIC_RE.test(val)) style.italic = true;
        }
      } else if (prop === 'font-family') {
        style.fontFamily = val;
        if (FONT_BOLD_RE.test(val) && style.bold === undefined) style.bold = true;
        if (FONT_ITALIC_RE.test(val) && style.italic === undefined) style.italic = true;
      } else if (prop === 'font-size') {
        var parsedSize = parseFontSizePx(val);
        if (parsedSize !== null) style.fontSize = parsedSize;
      } else if (prop === 'font-weight') {
        if (BOLD_RE.test(val)) {
          style.bold = true;
        } else if (/\b(normal|lighter|[1-5]00)\b/i.test(val)) {
          style.bold = false;
        }
      } else if (prop === 'font-style') {
        if (ITALIC_RE.test(val)) {
          style.italic = true;
        } else if (/\bnormal\b/i.test(val)) {
          style.italic = false;
        }
      } else if (prop === 'text-decoration' || prop === 'text-decoration-line') {
        if (STRIKE_RE.test(val)) {
          style.strike = true;
        } else if (/\bnone\b/i.test(val)) {
          style.strike = false;
        }
      } else if (prop === 'list-style-type' || prop === 'list-style') {
        style.listStyleType = val;
      }
    }
    return style;
  }

  function mergeStyle(target, source) {
    if (!source) return target;
    var keys = Object.keys(source);
    for (var i = 0; i < keys.length; i += 1) {
      var k = keys[i];
      if (source[k] !== undefined) {
        target[k] = source[k];
      }
    }
    return target;
  }

  function collectStyleElements(root) {
    var styles = [];
    if (!root) return styles;
    if (typeof root.querySelectorAll === 'function') {
      var found = root.querySelectorAll('style');
      for (var i = 0; i < found.length; i += 1) {
        styles.push(found[i]);
      }
      return styles;
    }
    (function walk(node) {
      if (!node) return;
      if (getTag(node) === 'STYLE') {
        styles.push(node);
        return;
      }
      var children = getChildList(node);
      for (var j = 0; j < children.length; j += 1) {
        walk(children[j]);
      }
    })(root);
    return styles;
  }

  function parseStylesheet(doc) {
    var byTag = Object.create(null);
    var byClass = Object.create(null);
    var byTagClass = Object.create(null);
    var styleEls = collectStyleElements(doc);
    var css = '';
    for (var i = 0; i < styleEls.length; i += 1) {
      css += '\n' + (styleEls[i].textContent || '');
    }
    css = css.replace(/\/\*[\s\S]*?\*\//g, '');
    var ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    var m;
    while ((m = ruleRe.exec(css)) !== null) {
      var selectorGroup = m[1].trim();
      if (!selectorGroup || selectorGroup.charAt(0) === '@') continue;
      var decls = parseDeclarations(m[2]);
      var selectors = selectorGroup.split(',');
      for (var s = 0; s < selectors.length; s += 1) {
        var sel = selectors[s].trim();
        var tcMatch = sel.match(/^([a-z0-9]+)?\.([a-zA-Z0-9_-]+)$/);
        if (tcMatch) {
          var tagPart = tcMatch[1] ? tcMatch[1].toUpperCase() : '';
          var clsPart = tcMatch[2];
          if (tagPart) {
            var key = tagPart + '.' + clsPart;
            byTagClass[key] = mergeStyle(byTagClass[key] || {}, decls);
          } else {
            byClass[clsPart] = mergeStyle(byClass[clsPart] || {}, decls);
          }
        } else if (/^[a-z0-9]+$/i.test(sel)) {
          var tKey = sel.toUpperCase();
          byTag[tKey] = mergeStyle(byTag[tKey] || {}, decls);
        }
      }
    }
    return { byTag: byTag, byClass: byClass, byTagClass: byTagClass };
  }

  function getElementStyle(el, sheet) {
    var tag = getTag(el);
    var style = {};
    if (sheet.byTag[tag]) mergeStyle(style, sheet.byTag[tag]);
    var classes = getClasses(el);
    for (var i = 0; i < classes.length; i += 1) {
      if (sheet.byClass[classes[i]]) mergeStyle(style, sheet.byClass[classes[i]]);
    }
    for (var j = 0; j < classes.length; j += 1) {
      var key = tag + '.' + classes[j];
      if (sheet.byTagClass[key]) mergeStyle(style, sheet.byTagClass[key]);
    }
    var inlineStyle = getAttr(el, 'style');
    if (inlineStyle) {
      mergeStyle(style, parseDeclarations(inlineStyle));
    }
    var faceAttr = getAttr(el, 'face').trim();
    if (faceAttr && !style.fontFamily) {
      style.fontFamily = faceAttr;
      if (FONT_BOLD_RE.test(faceAttr) && style.bold === undefined) style.bold = true;
      if (FONT_ITALIC_RE.test(faceAttr) && style.italic === undefined) style.italic = true;
    }
    return style;
  }

  function isMonoStyle(style) {
    return Boolean(style && style.fontFamily && MONO_FONT_RE.test(style.fontFamily));
  }

  function isImageAttachment(el) {
    var tag = getTag(el);
    if (tag === 'IMG') return true;
    if (tag === 'OBJECT') {
      var objType = getAttr(el, 'type').toLowerCase();
      var objData = getAttr(el, 'data');
      if (objType.indexOf('image/') === 0) return true;
      if (/^(cid:|data:image\/)/i.test(objData)) return true;
      if (IMAGE_EXT_RE.test(objData)) return true;
      return false;
    }
    if (tag === 'ATTACHMENT') {
      var attType = getAttr(el, 'type').toLowerCase();
      if (attType && attType.indexOf('image/') !== 0) return false;
      return true;
    }
    return false;
  }

  function isTransparentObject(el) {
    return getTag(el) === 'OBJECT' && !isImageAttachment(el);
  }

  function hasBlockChild(el) {
    var children = getChildList(el);
    for (var i = 0; i < children.length; i += 1) {
      var child = children[i];
      var tag = getTag(child);
      if (!tag) continue;
      if (BLOCK_TAGS[tag]) return true;
      if (
        isTransparentObject(child) ||
        tag === 'SPAN' ||
        tag === 'FONT' ||
        tag === 'B' ||
        tag === 'STRONG' ||
        tag === 'I' ||
        tag === 'EM' ||
        tag === 'U'
      ) {
        if (hasBlockChild(child)) return true;
      }
    }
    return false;
  }

  function extractRawText(node) {
    if (!node) return '';
    if (node.nodeType === 3) {
      return (node.nodeValue || '').replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n');
    }
    if (node.nodeType !== 1) return '';
    var tag = getTag(node);
    if (SKIP_TAGS[tag]) return '';
    if (tag === 'BR') return '\n';
    var children = getChildList(node);
    var out = '';
    for (var i = 0; i < children.length; i += 1) {
      out += extractRawText(children[i]);
    }
    return out;
  }

  function containsImage(node) {
    if (!node || node.nodeType !== 1) return false;
    if (isImageAttachment(node)) return true;
    var children = getChildList(node);
    for (var i = 0; i < children.length; i += 1) {
      if (containsImage(children[i])) return true;
    }
    return false;
  }

  function extractImageOnlyNodes(el) {
    var imgs = [];
    var ok = true;
    function walk(node) {
      if (!ok || !node) return;
      if (node.nodeType === 8) return;
      if (node.nodeType === 3) {
        var txt = (node.nodeValue || '').replace(/\u00a0/g, ' ').replace(/\s+/g, '');
        if (txt.length > 0) ok = false;
        return;
      }
      if (node.nodeType !== 1) return;
      var tag = getTag(node);
      if (SKIP_TAGS[tag] || tag === 'BR') return;
      if (isImageAttachment(node)) {
        imgs.push(node);
        return;
      }
      if (
        tag === 'SPAN' ||
        tag === 'FONT' ||
        tag === 'B' ||
        tag === 'STRONG' ||
        tag === 'I' ||
        tag === 'EM' ||
        tag === 'U' ||
        tag === 'A' ||
        isTransparentObject(node)
      ) {
        var kids = getChildList(node);
        for (var i = 0; i < kids.length; i += 1) {
          walk(kids[i]);
        }
        return;
      }
      ok = false;
    }
    var children = getChildList(el);
    for (var j = 0; j < children.length; j += 1) {
      walk(children[j]);
    }
    return ok && imgs.length > 0 ? imgs : null;
  }

  function isMonospaceBlock(el, sheet) {
    var tag = getTag(el);
    if (tag !== 'P' && tag !== 'DIV') return false;
    if (hasBlockChild(el)) return false;
    if (containsImage(el)) return false;
    var elStyle = getElementStyle(el, sheet);
    if (isMonoStyle(elStyle)) return true;

    var sawContent = false;
    var sawMonoElement = false;
    var allMono = true;
    var firstTextMono = null;
    var nonMonoHasAscii = false;
    function check(node, inheritedMono) {
      if (node.nodeType === 3) {
        var text = (node.nodeValue || '').replace(/\u00a0/g, ' ').trim();
        if (text.length > 0) {
          sawContent = true;
          if (firstTextMono === null) firstTextMono = inheritedMono;
          if (!inheritedMono) {
            allMono = false;
            if (/[\x21-\x7E]/.test(text)) nonMonoHasAscii = true;
          }
        }
        return;
      }
      if (node.nodeType !== 1) return;
      var t = getTag(node);
      if (SKIP_TAGS[t] || t === 'BR') return;
      var childStyle = getElementStyle(node, sheet);
      var monoNow = inheritedMono || t === 'CODE' || t === 'TT' || t === 'KBD' || t === 'SAMP' || isMonoStyle(childStyle);
      if (monoNow) sawMonoElement = true;
      var kids = getChildList(node);
      for (var i = 0; i < kids.length; i += 1) {
        check(kids[i], monoNow);
      }
    }
    var children = getChildList(el);
    for (var i = 0; i < children.length; i += 1) {
      check(children[i], false);
    }
    return (
      (allMono && (sawContent || sawMonoElement)) ||
      (sawContent && sawMonoElement && firstTextMono === true && !nonMonoHasAscii)
    );
  }

  function buildCodeFence(codeText, lang) {
    var matches = codeText.match(/`+/g);
    var maxLen = 0;
    if (matches) {
      for (var i = 0; i < matches.length; i += 1) {
        if (matches[i].length > maxLen) maxLen = matches[i].length;
      }
    }
    var fence = '';
    var fenceLen = Math.max(3, maxLen + 1);
    for (var j = 0; j < fenceLen; j += 1) fence += '`';
    var info = lang ? String(lang).trim() : '';
    var body = codeText;
    if (body.length > 0 && body.charAt(body.length - 1) === '\n') {
      body = body.slice(0, -1);
    }
    return fence + info + '\n' + body + '\n' + fence;
  }

  function extractCodeLang(preEl) {
    var candidates = [getAttr(preEl, 'data-lang'), getAttr(preEl, 'class')];
    var kids = getChildList(preEl);
    for (var i = 0; i < kids.length; i += 1) {
      if (getTag(kids[i]) === 'CODE') {
        candidates.push(getAttr(kids[i], 'data-lang'), getAttr(kids[i], 'class'));
        break;
      }
    }
    for (var j = 0; j < candidates.length; j += 1) {
      var val = candidates[j];
      if (!val) continue;
      var m = val.match(/(?:^|\s)(?:language|lang)-([a-zA-Z0-9_+#-]+)/);
      if (m) return m[1];
      if (j === 0 && /^[a-zA-Z0-9_+#-]+$/.test(val.trim())) return val.trim();
    }
    return '';
  }

  function getUniformLeafStyle(el, sheet) {
    var sawText = false;
    var allSized = true;
    var allBold = true;
    var minSize = Infinity;
    var maxSize = -Infinity;

    function walk(node, inheritedStyle) {
      if (!allSized) return;
      if (node.nodeType === 3) {
        var txt = (node.nodeValue || '').replace(/\u00a0/g, ' ');
        if (txt.trim().length > 0) {
          sawText = true;
          if (typeof inheritedStyle.fontSize !== 'number') {
            allSized = false;
            return;
          }
          if (inheritedStyle.fontSize < minSize) minSize = inheritedStyle.fontSize;
          if (inheritedStyle.fontSize > maxSize) maxSize = inheritedStyle.fontSize;
          if (!inheritedStyle.bold) allBold = false;
        }
        return;
      }
      if (node.nodeType !== 1) return;
      var tag = getTag(node);
      if (SKIP_TAGS[tag] || tag === 'BR' || tag === 'PRE' || tag === 'CODE' || tag === 'TT' || tag === 'KBD' || tag === 'SAMP') {
        return;
      }
      var nextStyle = mergeStyle({}, inheritedStyle);
      var elStyle = getElementStyle(node, sheet);
      mergeStyle(nextStyle, elStyle);
      if (isMonoStyle(nextStyle)) return;
      if (tag === 'B' || tag === 'STRONG') nextStyle.bold = true;
      var kids = getChildList(node);
      for (var i = 0; i < kids.length; i += 1) {
        walk(kids[i], nextStyle);
      }
    }

    var baseStyle = getElementStyle(el, sheet);
    var rootTag = getTag(el);
    if (rootTag === 'B' || rootTag === 'STRONG') baseStyle.bold = true;
    var children = getChildList(el);
    for (var i = 0; i < children.length; i += 1) {
      walk(children[i], baseStyle);
    }

    if (!sawText || !allSized || maxSize - minSize > 1.0) return null;
    return { fontSize: maxSize, bold: allBold };
  }

  function detectBodyStyle(bodyEl, sheet) {
    var counts = Object.create(null);
    function scan(node) {
      if (!node || node.nodeType !== 1) return;
      var tag = getTag(node);
      if (SKIP_TAGS[tag] || tag === 'PRE' || tag === 'TABLE' || tag === 'BLOCKQUOTE') return;
      if ((tag === 'P' || tag === 'DIV') && !hasBlockChild(node) && !isMonospaceBlock(node, sheet)) {
        var text = extractRawText(node).trim();
        if (text.length > 0) {
          var st = getElementStyle(node, sheet);
          if (typeof st.fontSize !== 'number') {
            var leafStyle = getUniformLeafStyle(node, sheet);
            if (leafStyle) st = leafStyle;
          }
          if (typeof st.fontSize === 'number') {
            var rounded = Math.round(st.fontSize * 2) / 2;
            var key = rounded + '|' + (st.bold ? '1' : '0');
            counts[key] = (counts[key] || 0) + 1;
          }
        }
        return;
      }
      var kids = getChildList(node);
      for (var i = 0; i < kids.length; i += 1) {
        scan(kids[i]);
      }
    }
    scan(bodyEl);

    var bestRegular = null;
    var bestRegularCount = 0;
    var bestAny = null;
    var bestAnyCount = 0;
    var keys = Object.keys(counts);
    for (var i = 0; i < keys.length; i += 1) {
      var parts = keys[i].split('|');
      var sz = parseFloat(parts[0]);
      var isBold = parts[1] === '1';
      var cnt = counts[keys[i]];
      if (sz >= 19.5) continue;
      if (cnt > bestAnyCount) {
        bestAnyCount = cnt;
        bestAny = { fontSize: sz, bold: isBold };
      }
      if (!isBold && sz < 19.5 && (cnt > bestRegularCount || (cnt === bestRegularCount && bestRegular && sz < bestRegular.fontSize))) {
        bestRegularCount = cnt;
        bestRegular = { fontSize: sz, bold: false };
      }
    }
    return bestRegular || bestAny;
  }

  function getHeadingStyleForBlock(el, sheet) {
    var st = getElementStyle(el, sheet);
    if (typeof st.fontSize === 'number') return st;
    var meaningfulKids = [];
    var kids = getChildList(el);
    for (var i = 0; i < kids.length; i += 1) {
      var k = kids[i];
      if (k.nodeType === 3) {
        if ((k.nodeValue || '').trim().length > 0) return st;
      } else if (k.nodeType === 1) {
        var t = getTag(k);
        if (!SKIP_TAGS[t] && t !== 'BR') meaningfulKids.push(k);
      }
    }
    if (meaningfulKids.length === 1) {
      var childStyle = getElementStyle(meaningfulKids[0], sheet);
      if (typeof childStyle.fontSize === 'number') {
        return mergeStyle(mergeStyle({}, st), childStyle);
      }
    }
    var uniformLeaf = getUniformLeafStyle(el, sheet);
    if (uniformLeaf) {
      return mergeStyle(mergeStyle({}, st), uniformLeaf);
    }
    return st;
  }

  function getHeadingLevelForBlock(el, sheet, bodyStyle) {
    var tag = getTag(el);
    if (HEADING_TAGS[tag]) return HEADING_TAGS[tag];
    if (tag !== 'P' && tag !== 'DIV') return 0;
    if (isMonospaceBlock(el, sheet)) return 0;
    var st = getHeadingStyleForBlock(el, sheet);
    if (typeof st.fontSize !== 'number') return 0;
    var sz = st.fontSize;
    if (sz >= 24 || (sz >= 19.5 && sz <= 21)) return 2;
    if ((sz >= 15.5 && sz < 19.5) || (sz > 21 && sz < 24)) {
      if (!bodyStyle) return 3;
      if (sz > bodyStyle.fontSize + 0.5 || (st.bold && !bodyStyle.bold)) return 3;
      return 0;
    }
    if (sz >= 14 && sz < 15.5 && st.bold) {
      if (!bodyStyle) return 4;
      if (sz > bodyStyle.fontSize + 0.1) return 4;
      if (!bodyStyle.bold && bodyStyle.fontSize <= 14.5) return 4;
    }
    return 0;
  }

  function isSafeHref(href) {
    var cleaned = String(href || '').replace(/[\u0000-\u0020]+/g, '');
    if (!cleaned) return false;
    if (/^(https?:|mailto:|tel:|applenotes:)/i.test(cleaned)) return true;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleaned)) return false;
    return /^(#|\/(?!\/)|\.\.?\/)/.test(cleaned);
  }

  function findCheckboxInput(node) {
    var kids = getChildList(node);
    for (var i = 0; i < kids.length; i += 1) {
      var k = kids[i];
      if (k.nodeType !== 1) continue;
      var t = getTag(k);
      if (t === 'UL' || t === 'OL') continue;
      if (t === 'INPUT' && getAttr(k, 'type').toLowerCase() === 'checkbox') return k;
      var nested = findCheckboxInput(k);
      if (nested) return nested;
    }
    return null;
  }

  function stripFileLinks(text) {
    return text
      .replace(/!\[[^\]]*\]\(file:\/\/\/[^)]*\)/gi, '')
      .replace(/\[([^\]]*)\]\(file:\/\/\/[^)]*\)/gi, '$1');
  }

  function normalizeInlineSpaces(str) {
    return str.replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n').replace(/[ \t\n]+/g, ' ');
  }

  function formatInlineCode(raw) {
    var text = raw.replace(/\u00a0/g, ' ').replace(/\r?\n/g, ' ');
    var m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
    var lead = m[1];
    var core = m[2];
    var trail = m[3];
    if (!core) return { lead: text, body: '', trail: '' };
    var backtickRuns = core.match(/`+/g);
    var maxRun = 0;
    if (backtickRuns) {
      for (var i = 0; i < backtickRuns.length; i += 1) {
        if (backtickRuns[i].length > maxRun) maxRun = backtickRuns[i].length;
      }
    }
    var ticks = '';
    for (var j = 0; j < maxRun + 1; j += 1) ticks += '`';
    var needsPad = core.charAt(0) === '`' || core.charAt(core.length - 1) === '`';
    return {
      lead: lead,
      body: ticks + (needsPad ? ' ' + core + ' ' : core) + ticks,
      trail: trail
    };
  }

  function mergeTextRuns(runs) {
    var merged = [];
    for (var i = 0; i < runs.length; i += 1) {
      var r = runs[i];
      if (r.kind === 'text') {
        if (!r.text) continue;
        var prev = merged[merged.length - 1];
        if (
          prev &&
          prev.kind === 'text' &&
          prev.bold === r.bold &&
          prev.italic === r.italic &&
          prev.strike === r.strike &&
          prev.code === r.code
        ) {
          prev.text += r.text;
        } else {
          merged.push({
            kind: 'text',
            text: r.text,
            bold: r.bold,
            italic: r.italic,
            strike: r.strike,
            code: r.code
          });
        }
      } else {
        merged.push(r);
      }
    }
    return merged;
  }

  function appendWithSingleSpace(acc, next) {
    if (!next) return acc;
    if (acc && acc.charAt(acc.length - 1) === ' ' && next.charAt(0) === ' ') {
      return acc + next.slice(1);
    }
    return acc + next;
  }

  function renderRunsAtLayer(runs, layerIndex) {
    var layers = [
      { key: 'bold', marker: '**' },
      { key: 'italic', marker: '*' },
      { key: 'strike', marker: '~~' }
    ];
    if (layerIndex >= layers.length) {
      var leafOut = '';
      for (var i = 0; i < runs.length; i += 1) {
        var r = runs[i];
        if (r.kind === 'raw') {
          leafOut += r.text;
        } else if (r.code) {
          var codeParts = formatInlineCode(r.text);
          leafOut = appendWithSingleSpace(leafOut, codeParts.lead);
          leafOut += codeParts.body;
          leafOut = appendWithSingleSpace(leafOut, codeParts.trail);
        } else {
          leafOut = appendWithSingleSpace(leafOut, r.text);
        }
      }
      return leafOut;
    }

    var layer = layers[layerIndex];
    var out = '';
    var idx = 0;
    while (idx < runs.length) {
      var cur = runs[idx];
      if (cur.kind !== 'text' || !cur[layer.key]) {
        var chunk = [];
        while (idx < runs.length && (runs[idx].kind !== 'text' || !runs[idx][layer.key])) {
          chunk.push(runs[idx]);
          idx += 1;
        }
        out = appendWithSingleSpace(out, renderRunsAtLayer(chunk, layerIndex + 1));
        continue;
      }

      var styled = [];
      while (idx < runs.length && runs[idx].kind === 'text' && runs[idx][layer.key]) {
        styled.push(runs[idx]);
        idx += 1;
      }
      var inner = renderRunsAtLayer(styled, layerIndex + 1);
      var m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
      var lead = m[1];
      var core = m[2];
      var trail = m[3];
      if (!core) {
        out = appendWithSingleSpace(out, inner);
      } else {
        out = appendWithSingleSpace(out, lead);
        out += layer.marker + core + layer.marker;
        out = appendWithSingleSpace(out, trail);
      }
    }
    return out;
  }

  function serializeRuns(runs) {
    var merged = mergeTextRuns(runs);
    if (!merged.length) return '';
    return renderRunsAtLayer(merged, 0);
  }

  function safeLinkHref(href) {
    var trimmed = href.trim();
    if (!trimmed) return '';
    if (/[\s()]/.test(trimmed)) {
      return '<' + trimmed.replace(/[<>]/g, encodeURIComponent) + '>';
    }
    return trimmed;
  }

  function formatImageMarkdown(imgToken, index) {
    return '![](moire-media://media/{{' + imgToken + '_' + index + '}})';
  }

  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function createConverter(doc, rawHtml, nativeMd) {
    var sheet = parseStylesheet(doc);
    var bodyStyle = detectBodyStyle(doc.body, sheet);
    var imgCount = 0;
    var galleryRanges = [];
    var rawDocText = (doc.body.textContent || '') + '\n' + String(rawHtml || '') + '\n' + String(nativeMd || '');
    var imgToken = 'MOIRE_IMG';
    var tokenSuffix = 2;
    while (rawDocText.indexOf('{{' + imgToken + '_') !== -1) {
      imgToken = 'MOIRE_IMG_' + tokenSuffix;
      tokenSuffix += 1;
    }
    var imgMdPrefix = '![](moire-media://media/{{' + imgToken + '_';

    function nextImageMarkdown() {
      imgCount += 1;
      return formatImageMarkdown(imgToken, imgCount);
    }

    function collectInlineSegments(nodes, ctx, segments, inTableCell) {
      function pushRun(run) {
        segments[segments.length - 1].runs.push(run);
      }

      function splitForImage() {
        var md = nextImageMarkdown();
        if (inTableCell) {
          pushRun({ kind: 'raw', text: md });
        } else {
          segments.push({ kind: 'img', text: md });
          segments.push({ kind: 'inline', runs: [] });
        }
      }

      function walk(node, state) {
        if (!node) return;
        if (node.nodeType === 3) {
          var val = state.code
            ? (node.nodeValue || '').replace(/\u00a0/g, ' ').replace(/\r?\n/g, ' ')
            : normalizeInlineSpaces(stripFileLinks(node.nodeValue || ''));
          if (val) {
            pushRun({
              kind: 'text',
              text: val,
              bold: state.bold,
              italic: state.italic,
              strike: state.strike,
              code: state.code
            });
          }
          return;
        }
        if (node.nodeType !== 1) return;
        var tag = getTag(node);
        if (SKIP_TAGS[tag]) return;
        if (tag === 'BR') {
          pushRun({ kind: 'raw', text: inTableCell ? ' ' : '\n' });
          return;
        }
        if (isImageAttachment(node)) {
          splitForImage();
          return;
        }
        if (tag === 'INPUT' && getAttr(node, 'type').toLowerCase() === 'checkbox') {
          return;
        }

        if (tag === 'A') {
          var href = getAttr(node, 'href').trim();
          if (!isSafeHref(href)) {
            var plainKids = getChildList(node);
            for (var p = 0; p < plainKids.length; p += 1) {
              walk(plainKids[p], state);
            }
            return;
          }
          var linkSegments = [{ kind: 'inline', runs: [] }];
          var linkKids = getChildList(node);
          for (var k = 0; k < linkKids.length; k += 1) {
            collectInlineSegments([linkKids[k]], state, linkSegments, inTableCell);
          }
          for (var s = 0; s < linkSegments.length; s += 1) {
            var seg = linkSegments[s];
            if (seg.kind === 'img') {
              if (inTableCell) {
                pushRun({ kind: 'raw', text: seg.text });
              } else {
                segments.push(seg);
                segments.push({ kind: 'inline', runs: [] });
              }
            } else {
              var label = serializeRuns(seg.runs).trim();
              if (label) {
                pushRun({ kind: 'raw', text: '[' + label + '](' + safeLinkHref(href) + ')' });
              }
            }
          }
          return;
        }

        var elStyle = getElementStyle(node, sheet);
        var nextState = {
          bold: state.bold,
          italic: state.italic,
          strike: state.strike,
          code: state.code
        };
        if (tag === 'B' || tag === 'STRONG' || elStyle.bold === true) nextState.bold = true;
        if (elStyle.bold === false && tag !== 'B' && tag !== 'STRONG') nextState.bold = false;
        if (tag === 'I' || tag === 'EM' || elStyle.italic === true) nextState.italic = true;
        if (elStyle.italic === false && tag !== 'I' && tag !== 'EM') nextState.italic = false;
        if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE' || elStyle.strike === true) nextState.strike = true;
        if (elStyle.strike === false && tag !== 'S' && tag !== 'DEL' && tag !== 'STRIKE') nextState.strike = false;
        if (tag === 'CODE' || tag === 'TT' || tag === 'KBD' || tag === 'SAMP' || isMonoStyle(elStyle)) {
          nextState.code = true;
        }

        var children = getChildList(node);
        for (var i = 0; i < children.length; i += 1) {
          walk(children[i], nextState);
        }
      }

      for (var i = 0; i < nodes.length; i += 1) {
        walk(nodes[i], ctx);
      }
    }

    function renderInlineNodes(nodes, inTableCell, baseState) {
      var segments = [{ kind: 'inline', runs: [] }];
      var initState = baseState || { bold: false, italic: false, strike: false, code: false };
      collectInlineSegments(nodes, initState, segments, inTableCell);
      var blocks = [];
      for (var i = 0; i < segments.length; i += 1) {
        var seg = segments[i];
        if (seg.kind === 'img') {
          blocks.push({ kind: 'img', text: seg.text });
        } else {
          var raw = serializeRuns(seg.runs);
          var lines = raw.split('\n');
          var cleanedLines = [];
          for (var l = 0; l < lines.length; l += 1) {
            cleanedLines.push(lines[l].replace(/[ \t]+$/g, '').replace(/^[ \t]+/g, ''));
          }
          var joined = cleanedLines.join('\n').trim();
          if (joined) {
            blocks.push({ kind: 'text', text: joined });
          }
        }
      }
      return blocks;
    }

    function getListMarker(listEl, liEl, isOrdered, orderNum) {
      var ariaChecked = getAttr(liEl, 'aria-checked').toLowerCase();
      var dataChecked = getAttr(liEl, 'data-checked').toLowerCase();
      if (ariaChecked === 'true' || dataChecked === 'true') return '- [x] ';
      if (ariaChecked === 'false' || dataChecked === 'false') return '- [ ] ';

      var checkbox = findCheckboxInput(liEl);
      if (checkbox) {
        var hasCheckedAttr = typeof checkbox.hasAttribute === 'function'
          ? checkbox.hasAttribute('checked')
          : (typeof checkbox.getAttribute === 'function' && checkbox.getAttribute('checked') !== null);
        return hasCheckedAttr || checkbox.checked === true ? '- [x] ' : '- [ ] ';
      }

      if (isOrdered) return orderNum + '. ';

      var liStyle = getElementStyle(liEl, sheet);
      var listStyle = getElementStyle(listEl, sheet);
      var lst = liStyle.listStyleType || listStyle.listStyleType || '';
      var classHints = (getAttr(liEl, 'class') + ' ' + getAttr(listEl, 'class')).trim();
      var combined = lst + ' ' + classHints;
      if (UNCHECKED_LIST_RE.test(lst)) return '- [ ] ';
      if (CHECKED_LIST_RE.test(lst)) return '- [x] ';
      if (/\b(unchecked|todo)\b/i.test(classHints)) return '- [ ] ';
      if (/\b(checked|done|completed)\b/i.test(classHints)) return '- [x] ';
      if (UNCHECKED_LIST_RE.test(combined) && lst) return '- [ ] ';
      return '- ';
    }

    function renderList(listEl, baseIndent) {
      var isOrdered = getTag(listEl) === 'OL';
      var startAttr = parseInt(getAttr(listEl, 'start'), 10);
      var orderNum = Number.isNaN(startAttr) ? 1 : startAttr;
      var indent = baseIndent || '';

      var outBlocks = [];
      var currentLines = [];

      function flushLines() {
        if (currentLines.length) {
          outBlocks.push(currentLines.join('\n'));
          currentLines = [];
        }
      }

      var lastChildIndent = indent + '  ';
      var children = getChildList(listEl);
      for (var i = 0; i < children.length; i += 1) {
        var child = children[i];
        var tag = getTag(child);
        if (tag === 'UL' || tag === 'OL') {
          var siblingNested = renderList(child, lastChildIndent);
          for (var s = 0; s < siblingNested.length; s += 1) {
            if (siblingNested[s].indexOf(imgMdPrefix) === 0 || siblingNested[s].indexOf('::moire-gallery\n') === 0) {
              flushLines();
              outBlocks.push(siblingNested[s]);
            } else {
              currentLines.push(siblingNested[s]);
            }
          }
          continue;
        }
        if (tag !== 'LI') continue;

        var marker = getListMarker(listEl, child, isOrdered, orderNum);
        var nestedIndent = indent + new Array((isOrdered ? marker.length : 2) + 1).join(' ');
        lastChildIndent = nestedIndent;
        var contIndent = nestedIndent;
        var wroteItemText = false;
        var sawNestedList = false;

        var inlineNodes = [];
        function flushItemInline() {
          if (!inlineNodes.length) return;
          var rendered = renderInlineNodes(inlineNodes, false);
          inlineNodes = [];
          for (var r = 0; r < rendered.length; r += 1) {
            var part = rendered[r];
            if (part.kind === 'img') {
              flushLines();
              outBlocks.push(part.text);
            } else {
              var lines = part.text.split('\n');
              if (!wroteItemText) {
                currentLines.push(indent + marker + lines[0]);
                for (var l = 1; l < lines.length; l += 1) {
                  currentLines.push(lines[l] ? contIndent + lines[l] : '');
                }
                wroteItemText = true;
              } else {
                for (var l2 = 0; l2 < lines.length; l2 += 1) {
                  currentLines.push(lines[l2] ? contIndent + lines[l2] : '');
                }
              }
            }
          }
        }

        var liKids = getChildList(child);
        for (var j = 0; j < liKids.length; j += 1) {
          var lk = liKids[j];
          var lTag = getTag(lk);
          if (lTag === 'UL' || lTag === 'OL') {
            flushItemInline();
            sawNestedList = true;
            var nested = renderList(lk, nestedIndent);
            for (var nb = 0; nb < nested.length; nb += 1) {
              if (nested[nb].indexOf(imgMdPrefix) === 0 || nested[nb].indexOf('::moire-gallery\n') === 0) {
                flushLines();
                outBlocks.push(nested[nb]);
              } else {
                currentLines.push(nested[nb]);
              }
            }
          } else {
            inlineNodes.push(lk);
          }
        }
        flushItemInline();

        if (wroteItemText || sawNestedList) {
          orderNum += 1;
        }
      }

      flushLines();
      return outBlocks;
    }

    function collectTableRows(tableEl) {
      var rows = [];
      var children = getChildList(tableEl);
      for (var i = 0; i < children.length; i += 1) {
        var child = children[i];
        var tag = getTag(child);
        if (tag === 'TR') {
          rows.push(child);
        } else if (tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT') {
          var secKids = getChildList(child);
          for (var j = 0; j < secKids.length; j += 1) {
            if (getTag(secKids[j]) === 'TR') rows.push(secKids[j]);
          }
        }
      }
      return rows;
    }

    function renderTableCell(cellEl) {
      var parts = [];
      function walkCellChildren(nodes) {
        var inlineBuf = [];
        function flushInline() {
          if (!inlineBuf.length) return;
          var rendered = renderInlineNodes(inlineBuf, true);
          for (var r = 0; r < rendered.length; r += 1) {
            if (rendered[r].text) parts.push(rendered[r].text);
          }
          inlineBuf = [];
        }
        for (var i = 0; i < nodes.length; i += 1) {
          var n = nodes[i];
          var tag = getTag(n);
          if (tag === 'P' || tag === 'DIV' || tag === 'LI' || tag === 'BLOCKQUOTE') {
            flushInline();
            walkCellChildren(getChildList(n));
          } else if (tag === 'UL' || tag === 'OL') {
            flushInline();
            var listBlocks = renderList(n, '');
            for (var lb = 0; lb < listBlocks.length; lb += 1) {
              parts.push(listBlocks[lb]);
            }
          } else {
            inlineBuf.push(n);
          }
        }
        flushInline();
      }
      walkCellChildren(getChildList(cellEl));
      var text = parts.join(' ')
        .replace(/\r?\n/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      return text.replace(/(\\*)\|/g, function (_, bs) {
        return bs + bs + '\\|';
      });
    }

    function renderTable(tableEl) {
      var trs = collectTableRows(tableEl);
      var matrix = [];
      var colCount = 0;
      for (var i = 0; i < trs.length; i += 1) {
        var cells = [];
        var trKids = getChildList(trs[i]);
        for (var j = 0; j < trKids.length; j += 1) {
          var tag = getTag(trKids[j]);
          if (tag === 'TH' || tag === 'TD') {
            cells.push(renderTableCell(trKids[j]));
          }
        }
        if (cells.length) {
          matrix.push(cells);
          if (cells.length > colCount) colCount = cells.length;
        }
      }
      if (!matrix.length || colCount === 0) return '';

      function formatRow(cells) {
        var padded = [];
        for (var c = 0; c < colCount; c += 1) {
          padded.push(c < cells.length ? cells[c] : '');
        }
        return '| ' + padded.join(' | ') + ' |';
      }

      var sepCells = [];
      for (var s = 0; s < colCount; s += 1) sepCells.push('---');

      var lines = [formatRow(matrix[0]), '| ' + sepCells.join(' | ') + ' |'];
      for (var r = 1; r < matrix.length; r += 1) {
        lines.push(formatRow(matrix[r]));
      }
      return lines.join('\n');
    }

    function renderBlockSequence(nodes) {
      var blocks = [];
      var monoBuffer = [];
      var inlineBuffer = [];

      function flushMono() {
        if (!monoBuffer.length) return;
        var start = 0;
        var end = monoBuffer.length;
        while (start < end && monoBuffer[start].trim() === '') start += 1;
        while (end > start && monoBuffer[end - 1].trim() === '') end -= 1;
        if (start < end) {
          blocks.push(buildCodeFence(monoBuffer.slice(start, end).join('\n'), ''));
        }
        monoBuffer = [];
      }

      function flushInline() {
        if (!inlineBuffer.length) return;
        var rendered = renderInlineNodes(inlineBuffer, false);
        for (var i = 0; i < rendered.length; i += 1) {
          if (rendered[i].text) blocks.push(rendered[i].text);
        }
        inlineBuffer = [];
      }

      function processBlock(el) {
        var tag = getTag(el);
        if (SKIP_TAGS[tag]) return;

        if (tag === 'PRE') {
          flushInline();
          flushMono();
          var preText = extractRawText(el);
          var lang = extractCodeLang(el);
          if (preText.length > 0) {
            blocks.push(buildCodeFence(preText, lang));
          }
          return;
        }

        if ((tag === 'DIV' || tag === 'P' || isTransparentObject(el)) && (isTransparentObject(el) || hasBlockChild(el))) {
          flushInline();
          flushMono();
          var divBlocks = renderBlockSequence(getChildList(el));
          for (var db = 0; db < divBlocks.length; db += 1) {
            blocks.push(divBlocks[db]);
          }
          return;
        }

        if (tag === 'DIV' || tag === 'P' || tag === 'FIGURE') {
          var imgOnly = extractImageOnlyNodes(el);
          if (imgOnly) {
            flushInline();
            flushMono();
            if (imgOnly.length === 1) {
              blocks.push(nextImageMarkdown());
            } else {
              var gStart = imgCount + 1;
              var gLines = [];
              for (var gi = 0; gi < imgOnly.length; gi += 1) {
                gLines.push(nextImageMarkdown());
              }
              galleryRanges.push({ start: gStart, end: imgCount });
              blocks.push('::moire-gallery\n' + gLines.join('\n') + '\n::');
            }
            return;
          }
        }

        if (isMonospaceBlock(el, sheet)) {
          flushInline();
          var line = extractRawText(el).replace(/\r?\n$/, '');
          monoBuffer.push(line);
          return;
        }

        if (tag === 'SECTION' || tag === 'ARTICLE' || tag === 'MAIN' || tag === 'HEADER' || tag === 'FOOTER' || tag === 'FIGURE') {
          flushInline();
          flushMono();
          var secBlocks = renderBlockSequence(getChildList(el));
          for (var sb = 0; sb < secBlocks.length; sb += 1) {
            blocks.push(secBlocks[sb]);
          }
          return;
        }

        if (tag === 'HR') {
          flushInline();
          flushMono();
          blocks.push('---');
          return;
        }

        if (tag === 'UL' || tag === 'OL') {
          flushInline();
          flushMono();
          var listBlocks = renderList(el, '');
          for (var lb = 0; lb < listBlocks.length; lb += 1) {
            blocks.push(listBlocks[lb]);
          }
          return;
        }

        if (tag === 'BLOCKQUOTE') {
          flushInline();
          flushMono();
          var innerBlocks = renderBlockSequence(getChildList(el));
          if (innerBlocks.length) {
            var quotedLines = innerBlocks.join('\n\n').split('\n');
            var formatted = [];
            for (var q = 0; q < quotedLines.length; q += 1) {
              formatted.push(quotedLines[q] ? '> ' + quotedLines[q] : '>');
            }
            blocks.push(formatted.join('\n'));
          }
          return;
        }

        if (tag === 'TABLE') {
          flushInline();
          flushMono();
          var tableMd = renderTable(el);
          if (tableMd) blocks.push(tableMd);
          return;
        }

        if (tag === 'P' || tag === 'DIV' || HEADING_TAGS[tag]) {
          flushInline();
          flushMono();
          var headingLevel = getHeadingLevelForBlock(el, sheet, bodyStyle);
          var elStyle = getElementStyle(el, sheet);
          var baseState = {
            bold: elStyle.bold === true && headingLevel === 0,
            italic: elStyle.italic === true,
            strike: elStyle.strike === true,
            code: false
          };
          var pRendered = renderInlineNodes(getChildList(el), false, baseState);
          var headingPrefix = headingLevel > 0 ? new Array(headingLevel + 1).join('#') + ' ' : '';
          var wroteHeading = false;
          for (var pr = 0; pr < pRendered.length; pr += 1) {
            var seg = pRendered[pr];
            if (seg.kind === 'img') {
              blocks.push(seg.text);
            } else if (headingLevel > 0 && !wroteHeading) {
              blocks.push(headingPrefix + seg.text.replace(/\r?\n/g, ' ').trim());
              wroteHeading = true;
            } else {
              blocks.push(seg.text);
            }
          }
          return;
        }
      }

      for (var i = 0; i < nodes.length; i += 1) {
        var node = nodes[i];
        if (node.nodeType === 8) continue;
        if (node.nodeType === 1) {
          var tag = getTag(node);
          if (SKIP_TAGS[tag]) continue;
          if (BLOCK_TAGS[tag]) {
            processBlock(node);
            continue;
          }
          if (isTransparentObject(node)) {
            flushInline();
            flushMono();
            var objBlocks = renderBlockSequence(getChildList(node));
            for (var ob = 0; ob < objBlocks.length; ob += 1) {
              blocks.push(objBlocks[ob]);
            }
            continue;
          }
          if (isImageAttachment(node)) {
            flushInline();
            flushMono();
            blocks.push(nextImageMarkdown());
            continue;
          }
        }
        if (node.nodeType === 3 && !(node.nodeValue || '').trim() && monoBuffer.length > 0) {
          continue;
        }
        if (monoBuffer.length > 0) {
          if (node.nodeType === 3 && !(node.nodeValue || '').trim()) continue;
          flushMono();
        }
        inlineBuffer.push(node);
      }

      flushInline();
      flushMono();
      return blocks;
    }

    var allBlocks = renderBlockSequence(getChildList(doc.body));
    var nonEmpty = [];
    for (var i = 0; i < allBlocks.length; i += 1) {
      if (allBlocks[i] && allBlocks[i].trim().length > 0) {
        nonEmpty.push(allBlocks[i]);
      }
    }
    var markdown = nonEmpty.join('\n\n').trim();
    return {
      markdown: markdown,
      imgCount: imgCount,
      imgToken: imgToken,
      galleryRanges: galleryRanges,
      renderTable: renderTable
    };
  }

  function sanitizeHtmlImages(doc, imgToken) {
    var htmlImgCount = 0;

    function stripDataImageAttrs(el) {
      if (!el || !el.attributes) return;
      var toRemove = [];
      for (var i = 0; i < el.attributes.length; i += 1) {
        var attr = el.attributes[i];
        var name = attr.name.toLowerCase();
        var val = String(attr.value || '');
        if (DATA_IMAGE_RE.test(val) || name === 'srcset' || name === 'data-src' || name === 'data-original') {
          if (name === 'style') {
            var cleanedStyle = val.replace(/url\((["']?)data:image\/[\s\S]*?\1\)/gi, 'none');
            if (cleanedStyle !== val) el.setAttribute(attr.name, cleanedStyle);
          } else {
            toRemove.push(attr.name);
          }
        }
      }
      for (var r = 0; r < toRemove.length; r += 1) {
        el.removeAttribute(toRemove[r]);
      }
    }

    function walk(node) {
      if (!node || node.nodeType !== 1) return;
      var tag = getTag(node);
      if (SKIP_TAGS[tag]) return;
      if (isImageAttachment(node)) {
        htmlImgCount += 1;
        var placeholderSrc = 'moire-media://media/{{' + imgToken + '_' + htmlImgCount + '}}';
        if (tag === 'IMG') {
          stripDataImageAttrs(node);
          node.setAttribute('src', placeholderSrc);
        } else if (node.parentNode) {
          var replacement = doc.createElement('img');
          replacement.setAttribute('src', placeholderSrc);
          node.parentNode.replaceChild(replacement, node);
        }
        return;
      }
      stripDataImageAttrs(node);
      var children = getChildList(node);
      for (var i = 0; i < children.length; i += 1) {
        walk(children[i]);
      }
    }

    walk(doc.body);
    var cleanHtml = doc.body.innerHTML || '';
    if (DATA_IMAGE_RE.test(cleanHtml)) {
      throw new Error('Residual data:image/ payload remained in sanitized HTML');
    }
    return {
      cleanHtml: cleanHtml,
      imgCount: htmlImgCount
    };
  }

  function analyzeMarkdownStructure(md) {
    var lines = String(md || '').split(/\r?\n/);
    var inFence = false;
    var fenceChar = '';
    var fenceLen = 0;
    var stats = { fences: 0, headings: 0, checklists: 0, quotes: 0, bold: 0 };
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var fm = line.match(/^([ \t]{0,3})(`{3,}|~{3,})(.*)$/);
      if (fm) {
        var run = fm[2];
        var ch = run.charAt(0);
        if (!inFence) {
          inFence = true;
          fenceChar = ch;
          fenceLen = run.length;
        } else if (ch === fenceChar && run.length >= fenceLen && fm[3].trim() === '') {
          inFence = false;
          stats.fences += 1;
        }
        continue;
      }
      if (inFence) continue;
      if (/^[ \t]{0,3}#{1,6}[ \t]+\S/.test(line)) stats.headings += 1;
      if (/^[ \t]*[-*+][ \t]+\[[ xX]\]/.test(line)) stats.checklists += 1;
      if (/^[ \t]*>[ \t]?\S/.test(line)) stats.quotes += 1;
      var boldMatches = line.match(/\*{2,}[^*\n]+\*{2,}/g);
      if (boldMatches) stats.bold += boldMatches.length;
    }
    return stats;
  }

  function normalizeForAnchor(str) {
    return String(str || '')
      .replace(/^[ \t]*#{1,6}[ \t]+/, '')
      .replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+(?:\[[ xX]\][ \t]+)?/, '')
      .replace(/^[ \t]*>[ \t]?/, '')
      .replace(/\+\+/g, '')
      .replace(/[*_~`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function containsTable(el) {
    if (!el || el.nodeType !== 1) return false;
    if (getTag(el) === 'TABLE') return true;
    var kids = getChildList(el);
    for (var i = 0; i < kids.length; i += 1) {
      if (containsTable(kids[i])) return true;
    }
    return false;
  }

  function extractTablesWithAnchors(doc, renderTableFn) {
    var results = [];
    var topBlocks = getChildList(doc.body);
    function findTablesIn(node, anchorText) {
      if (!node || node.nodeType !== 1) return;
      var tag = getTag(node);
      if (tag === 'TABLE') {
        var md = renderTableFn(node);
        if (md) results.push({ md: md, anchor: anchorText });
        return;
      }
      var kids = getChildList(node);
      var localAnchor = anchorText;
      for (var i = 0; i < kids.length; i += 1) {
        var k = kids[i];
        if (k.nodeType === 1) {
          var kt = getTag(k);
          if (kt === 'TABLE') {
            var tableMd = renderTableFn(k);
            if (tableMd) results.push({ md: tableMd, anchor: localAnchor });
          } else {
            findTablesIn(k, localAnchor);
            var txt = extractRawText(k).trim();
            if (txt && kt !== 'OBJECT' && !containsTable(k)) {
              var parts = txt.split(/\n+/).filter(Boolean);
              if (parts.length) localAnchor = normalizeForAnchor(parts[parts.length - 1]);
            }
          }
        }
      }
    }
    var lastAnchor = '';
    for (var i = 0; i < topBlocks.length; i += 1) {
      var blk = topBlocks[i];
      if (blk.nodeType !== 1) continue;
      if (containsTable(blk)) {
        findTablesIn(blk, lastAnchor);
      } else {
        var rawTxt = extractRawText(blk).trim();
        if (rawTxt) {
          var tParts = rawTxt.split(/\n+/).filter(Boolean);
          if (tParts.length) lastAnchor = normalizeForAnchor(tParts[tParts.length - 1]);
        }
      }
    }
    return results;
  }

  function extractImageBlocksWithAnchors(doc, imgToken) {
    var blocks = [];
    var imgIndex = 0;
    var lastAnchor = '';

    function recordAnchor(el) {
      var txt = extractRawText(el).trim();
      if (!txt) return;
      var parts = txt.split(/\n+/).filter(Boolean);
      if (parts.length) lastAnchor = normalizeForAnchor(parts[parts.length - 1]);
    }

    function walk(node) {
      if (!node || node.nodeType !== 1) return;
      var tag = getTag(node);
      if (SKIP_TAGS[tag]) return;
      if (!containsImage(node)) {
        if (!containsTable(node)) recordAnchor(node);
        return;
      }
      if (isImageAttachment(node)) {
        imgIndex += 1;
        blocks.push({ md: formatImageMarkdown(imgToken, imgIndex), anchor: lastAnchor });
        return;
      }
      if ((tag === 'DIV' || tag === 'P' || tag === 'FIGURE') && !hasBlockChild(node)) {
        var imgOnly = extractImageOnlyNodes(node);
        if (imgOnly) {
          if (imgOnly.length === 1) {
            imgIndex += 1;
            blocks.push({ md: formatImageMarkdown(imgToken, imgIndex), anchor: lastAnchor });
          } else {
            var lines = [];
            for (var gi = 0; gi < imgOnly.length; gi += 1) {
              imgIndex += 1;
              lines.push(formatImageMarkdown(imgToken, imgIndex));
            }
            blocks.push({ md: '::moire-gallery\n' + lines.join('\n') + '\n::', anchor: lastAnchor });
          }
          return;
        }
      }
      var kids = getChildList(node);
      for (var i = 0; i < kids.length; i += 1) {
        if (kids[i].nodeType === 1) walk(kids[i]);
      }
    }

    walk(doc.body);
    return { blocks: blocks, imgCount: imgIndex };
  }

  function insertAnchoredBlocks(outLines, anchoredBlocks, normNoteName) {
    if (!anchoredBlocks.length) return outLines;
    var fenceAt = new Array(outLines.length);
    var scanFence = false;
    var scanChar = '';
    var scanLen = 0;
    var firstNonEmptyIdx = -1;
    for (var fi = 0; fi < outLines.length; fi += 1) {
      var curLine = outLines[fi];
      if (firstNonEmptyIdx === -1 && curLine.trim() !== '') {
        firstNonEmptyIdx = fi;
      }
      var sfm = curLine.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
      if (sfm) {
        var srun = sfm[1];
        var sch = srun.charAt(0);
        if (!scanFence) {
          scanFence = true;
          scanChar = sch;
          scanLen = srun.length;
        } else if (sch === scanChar && srun.length >= scanLen && sfm[2].trim() === '') {
          scanFence = false;
        }
        fenceAt[fi] = true;
        continue;
      }
      fenceAt[fi] = scanFence;
    }

    var firstLineIsTitle =
      Boolean(normNoteName) &&
      firstNonEmptyIdx !== -1 &&
      !fenceAt[firstNonEmptyIdx] &&
      normalizeTitleForCompare(outLines[firstNonEmptyIdx]) === normNoteName;

    var matchIdx = new Array(anchoredBlocks.length);
    var searchFrom = 0;
    for (var b = 0; b < anchoredBlocks.length; b += 1) {
      var item = anchoredBlocks[b];
      matchIdx[b] = -1;
      if (item.anchor) {
        if (normNoteName && normalizeTitleForCompare(item.anchor) === normNoteName && !firstLineIsTitle) {
          matchIdx[b] = 0;
          continue;
        }
        for (var j = searchFrom; j < outLines.length; j += 1) {
          if (fenceAt[j]) continue;
          var normLine = normalizeForAnchor(outLines[j]);
          if (normLine && (normLine === item.anchor || normLine.indexOf(item.anchor) !== -1 || item.anchor.indexOf(normLine) !== -1)) {
            matchIdx[b] = j + 1;
            searchFrom = j + 1;
            break;
          }
        }
      }
    }

    // Group insertions by target line index while preserving strict relative order.
    var buckets = Object.create(null);
    function pushAt(pos, md) {
      if (!buckets[pos]) buckets[pos] = [];
      buckets[pos].push(md);
    }

    for (var k = 0; k < anchoredBlocks.length; k += 1) {
      var pos = matchIdx[k];
      if (pos === -1) {
        var nextPos = -1;
        for (var n = k + 1; n < anchoredBlocks.length; n += 1) {
          if (matchIdx[n] !== -1) {
            nextPos = matchIdx[n] - 1;
            break;
          }
        }
        if (nextPos !== -1) {
          pos = nextPos;
        } else {
          pos = outLines.length;
        }
      }
      pushAt(pos, anchoredBlocks[k].md);
    }

    var result = [];
    for (var li = 0; li <= outLines.length; li += 1) {
      if (buckets[li]) {
        for (var bi = 0; bi < buckets[li].length; bi += 1) {
          result.push('');
          result.push(buckets[li][bi]);
          result.push('');
        }
      }
      if (li < outLines.length) {
        result.push(outLines[li]);
      }
    }
    return result;
  }

  function collapseBlankLinesOutsideCode(md) {
    var lines = String(md || '').split('\n');
    var out = [];
    var inFence = false;
    var fChar = '';
    var fLen = 0;
    var blanks = 0;
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var fm = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
      if (fm) {
        if (!inFence) {
          inFence = true;
          fChar = fm[1].charAt(0);
          fLen = fm[1].length;
        } else if (fm[1].charAt(0) === fChar && fm[1].length >= fLen && fm[2].trim() === '') {
          inFence = false;
        }
        blanks = 0;
        out.push(line);
        continue;
      }
      if (inFence) {
        out.push(line);
        continue;
      }
      if (line.trim() === '') {
        blanks += 1;
        if (blanks <= 1) out.push('');
      } else {
        blanks = 0;
        out.push(line);
      }
    }
    return out.join('\n').trim();
  }

  function applyGalleryRangesToMarkdown(markdown, galleryRanges, imgToken) {
    var result = String(markdown || '');
    for (var i = 0; i < galleryRanges.length; i += 1) {
      var range = galleryRanges[i];
      if (range.end <= range.start) continue;
      var parts = [];
      var lines = [];
      for (var k = range.start; k <= range.end; k += 1) {
        parts.push(escapeRegExp(formatImageMarkdown(imgToken, k)));
        lines.push(formatImageMarkdown(imgToken, k));
      }
      var re = new RegExp(parts.join('[ \\t\\r\\n]*'));
      if (re.test(result)) {
        result = result.replace(re, '::moire-gallery\n' + lines.join('\n') + '\n::');
      }
    }
    return result;
  }

  function countImagePlaceholders(markdown, imgToken) {
    var re = new RegExp('\\{\\{' + escapeRegExp(imgToken) + '_(\\d+)\\}\\}', 'g');
    var seen = Object.create(null);
    var total = 0;
    var m;
    while ((m = re.exec(String(markdown || ''))) !== null) {
      total += 1;
      seen[m[1]] = true;
    }
    return { total: total, unique: Object.keys(seen).length, seen: seen };
  }

  function hasIndentedListAfterFence(linesArr, openIdx, fChar, fLen) {
    for (var k = openIdx + 1; k < linesArr.length; k += 1) {
      var cm = linesArr[k].match(/^([ \t]{0,3})(`{3,}|~{3,})(.*)$/);
      if (cm && cm[2].charAt(0) === fChar && cm[2].length >= fLen && cm[3].trim() === '') {
        for (var n = k + 1; n < linesArr.length; n += 1) {
          if (linesArr[n].trim() === '') continue;
          return /^[ \t]{2,}(?:[-*+]|\d+[.)])[ \t]+/.test(linesArr[n]);
        }
        return false;
      }
    }
    return false;
  }

  function normalizeTitleForCompare(str) {
    return String(str || '')
      .replace(/^[ \t]*#{1,6}[ \t]+/, '')
      .replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+(?:\[[ xX]\][ \t]+)?/, '')
      .replace(/^[ \t]*>[ \t]?/, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\+\+/g, '')
      .replace(/\\([\\`*{}\[\]()#+\-.!_>|])/g, '$1')
      .replace(/[*_~`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function ensureLeadingTitle(markdown, noteName) {
    var cleanName = String(noteName || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanName) return markdown;
    var mdStr = String(markdown || '');
    var headingLine = /^#[^\s#]/.test(cleanName) ? cleanName : '# ' + cleanName;
    if (!mdStr.trim()) return headingLine;
    var lines = mdStr.split(/\r?\n/);
    var firstLine = '';
    for (var i = 0; i < lines.length; i += 1) {
      if (lines[i].trim() !== '') {
        firstLine = lines[i];
        break;
      }
    }
    if (/^(`{3,}|~{3,})/.test(cleanName) && /^[ \t]*(`{3,}|~{3,})/.test(firstLine)) {
      return mdStr;
    }
    var normFirst = normalizeTitleForCompare(firstLine);
    var normName = normalizeTitleForCompare(cleanName);
    var prefixName = normName.replace(/(?:…|\.{3})$/, '').trim();
    if (normFirst === normName || (prefixName.length >= 12 && normFirst.indexOf(prefixName) === 0)) {
      return mdStr;
    }
    return headingLine + '\n\n' + mdStr;
  }

  function finalizeNativeMarkdown(nativeMd, doc, renderTableFn, imgToken, galleryRanges, normNoteName) {
    var lines = String(nativeMd || '').replace(/\r\n?/g, '\n').split('\n');
    var outLines = [];
    var inFence = false;
    var fenceChar = '';
    var fenceLen = 0;
    var fencePad = '';
    var listContentIndent = 0;
    var hadBlankSinceList = false;
    var nativeImgCount = 0;

    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var fm = line.match(/^([ \t]{0,3})(`{3,}|~{3,})(.*)$/);
      if (fm) {
        var run = fm[2];
        var ch = run.charAt(0);
        if (!inFence) {
          inFence = true;
          fenceChar = ch;
          fenceLen = run.length;
          if (listContentIndent > 0 && (!hadBlankSinceList || hasIndentedListAfterFence(lines, i, ch, run.length))) {
            var existingCols = fm[1].replace(/\t/g, '    ').length;
            fencePad = listContentIndent > existingCols ? new Array(listContentIndent - existingCols + 1).join(' ') : '';
          } else {
            listContentIndent = 0;
            hadBlankSinceList = false;
            fencePad = '';
          }
          outLines.push(fencePad + line);
        } else if (ch === fenceChar && run.length >= fenceLen && fm[3].trim() === '') {
          outLines.push(fencePad + line);
          inFence = false;
          if (fencePad) {
            hadBlankSinceList = false;
          }
          fencePad = '';
        } else {
          outLines.push(fencePad + line);
        }
        continue;
      }
      if (inFence) {
        outLines.push(line ? fencePad + line : '');
        continue;
      }
      var cleaned = line.replace(/[ \t]+$/, '');
      cleaned = cleaned.replace(/\+\+((?:[^+\n]|\+(?!\+))+)\+\+/g, '$1');
      cleaned = cleaned.replace(/\*{4,}([^*\n]+)\*{4,}/g, '**$1**');
      cleaned = cleaned.replace(/!\[[^\]]*\]\((?:Attachments\/|file:\/\/\/)[^)]+\)/gi, function () {
        nativeImgCount += 1;
        return formatImageMarkdown(imgToken, nativeImgCount);
      });
      if (cleaned.trim() === '') {
        if (listContentIndent > 0) hadBlankSinceList = true;
        outLines.push('');
        continue;
      }
      var lm = cleaned.match(/^([ \t]*)([-*+]|\d+[.)])([ \t]+)/);
      if (lm) {
        var lmLeadCols = lm[1].replace(/\t/g, '    ').length;
        if (listContentIndent === 0 && lmLeadCols >= 4) {
          cleaned = cleaned.replace(/^[ \t]+/, '');
          listContentIndent = lm[2].length + lm[3].length;
        } else {
          listContentIndent = lmLeadCols + lm[2].length + lm[3].length;
        }
        hadBlankSinceList = false;
      } else {
        var lineLeadCols = cleaned.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;
        if (lineLeadCols < listContentIndent) {
          listContentIndent = 0;
          hadBlankSinceList = false;
        }
      }
      outLines.push(cleaned);
    }

    var tables = extractTablesWithAnchors(doc, renderTableFn);
    if (tables.length > 0) {
      outLines = insertAnchoredBlocks(outLines, tables, normNoteName);
    }

    var markdown = collapseBlankLinesOutsideCode(outLines.join('\n'));
    if (nativeImgCount > 0 && galleryRanges && galleryRanges.length > 0) {
      markdown = applyGalleryRangesToMarkdown(markdown, galleryRanges, imgToken);
    }
    return {
      markdown: markdown,
      lines: outLines,
      imgCount: nativeImgCount,
      imgToken: imgToken
    };
  }

  var LOCK_KEYS = {
    password: true,
    '密码': true,
    locked: true,
    '锁定': true,
    private: true
  };
  var TRUTHY_LOCK_RE = /^(yes|true|1|on|是)$/i;
  var FALSY_LOCK_RE = /^(no|false|0|off|否)$/i;
  var BARE_DELIM_RE = /^\s*:?-{3,}:?\s*$/;

  function invalidLockError(noteLabel) {
    return new Error('Invalid password/lock table in note "' + String(noteLabel || '') + '": include a "name | value" header row and a non-empty password.');
  }

  function normalizeHeaderKey(value) {
    return String(value || '').trim().toLowerCase().replace(/[^a-z]/g, '');
  }

  function normalizeLockKey(value) {
    return String(value || '').trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  }

  function stripTags(value) {
    return String(value || '').replace(/<[^>]+>/g, '');
  }

  var NAMED_ENTITIES = {
    nbsp: ' ',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'"
  };

  function safeFromCodePoint(cp) {
    if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return '';
    return String.fromCodePoint(cp);
  }

  function decodeBasicEntities(value) {
    return String(value || '').replace(
      /&(nbsp|amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi,
      function (full, entity) {
        var lower = entity.toLowerCase();
        if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)) {
          return NAMED_ENTITIES[lower];
        }
        if (lower.charAt(1) === 'x') {
          return safeFromCodePoint(parseInt(lower.slice(2), 16));
        }
        if (lower.charAt(0) === '#') {
          return safeFromCodePoint(Number(lower.slice(1)));
        }
        return full;
      }
    );
  }

  function rawCellText(value) {
    return decodeBasicEntities(stripTags(String(value || ''))).trim();
  }

  function plainCell(value) {
    return decodeBasicEntities(
      String(value || '')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, '')
    )
      .replace(/!\[([^\]]*)\]\((?:[^()\s]|\([^()\s]*\))+\)/g, '$1')
      .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g, '$1')
      .trim()
      .replace(/^(?:\*\*|__|`)(.*)(?:\*\*|__|`)$/, '$1')
      .replace(/^[*_`]+|[*_`]+$/g, '')
      .trim();
  }

  function rowHasLockKey(cells) {
    for (var i = 0; i < cells.length; i += 1) {
      if (LOCK_KEYS[normalizeLockKey(plainCell(cells[i]))]) return true;
    }
    return false;
  }

  function splitPipeRow(line) {
    var trimmed = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '');
    var out = [];
    var cur = '';
    for (var i = 0; i < trimmed.length; i += 1) {
      var ch = trimmed.charAt(i);
      if (ch === '\\' && i + 1 < trimmed.length && trimmed.charAt(i + 1) === '|') {
        cur += '|';
        i += 1;
      } else if (ch === '|') {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function isBareDelimiterLine(line) {
    return BARE_DELIM_RE.test(String(line || ''));
  }

  function isPipeOrBareDelimLine(line) {
    return String(line || '').indexOf('|') !== -1 || isBareDelimiterLine(line);
  }

  function isPipeDelimiterCells(cells) {
    return cells.length > 0 && cells.every(function (c) {
      return /^:?-{3,}:?$/.test(c.trim());
    });
  }

  function collectHtmlTableRows(tableEl) {
    var rows = [];
    var children = getChildList(tableEl);
    for (var i = 0; i < children.length; i += 1) {
      var child = children[i];
      var tag = getTag(child);
      if (tag === 'TR') {
        rows.push(child);
      } else if (tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT') {
        var secKids = getChildList(child);
        for (var j = 0; j < secKids.length; j += 1) {
          if (getTag(secKids[j]) === 'TR') rows.push(secKids[j]);
        }
      }
    }
    return rows;
  }

  function inspectNoteLockState(doc, markdown, noteLabel) {
    var hasLock = false;
    var tables = doc && typeof doc.getElementsByTagName === 'function' ? doc.getElementsByTagName('table') : [];
    for (var t = 0; t < tables.length; t += 1) {
      var trs = collectHtmlTableRows(tables[t]);
      var rows = [];
      for (var i = 0; i < trs.length; i += 1) {
        var cells = [];
        var trKids = getChildList(trs[i]);
        for (var j = 0; j < trKids.length; j += 1) {
          var tag = getTag(trKids[j]);
          if (tag === 'TH' || tag === 'TD') {
            cells.push(String(trKids[j].textContent || '').trim());
          }
        }
        if (cells.length) rows.push(cells);
      }
      if (!rows.length) continue;
      var header = rows[0].map(function (c) { return normalizeHeaderKey(plainCell(c)); });
      var nameIdx = header.indexOf('name');
      var valueIdx = header.indexOf('value');
      if (nameIdx !== -1 && valueIdx !== -1) {
        for (var r = 1; r < rows.length; r += 1) {
          if (rows[r].length !== rows[0].length) {
            for (var rm = r; rm < rows.length; rm += 1) {
              if (rowHasLockKey(rows[rm])) {
                throw invalidLockError(noteLabel);
              }
            }
            break;
          }
          var nameKey = normalizeLockKey(plainCell(rows[r][nameIdx]));
          if (LOCK_KEYS[nameKey]) {
            var val = rows[r][valueIdx].trim();
            if (nameKey === 'password' || nameKey === '密码') {
              if (!val) throw invalidLockError(noteLabel);
              hasLock = true;
            } else {
              var boolVal = plainCell(rows[r][valueIdx]);
              if (TRUTHY_LOCK_RE.test(boolVal)) {
                hasLock = true;
              } else if (!FALSY_LOCK_RE.test(boolVal)) {
                throw invalidLockError(noteLabel);
              }
            }
          }
        }
      } else {
        for (var r2 = 0; r2 < rows.length; r2 += 1) {
          if (LOCK_KEYS[normalizeLockKey(plainCell(rows[r2][0]))]) {
            throw invalidLockError(noteLabel);
          }
        }
      }
    }

    if (typeof markdown === 'string' && markdown.trim()) {
      var lines = markdown.split(/\r?\n/);
      var inFence = false;
      var fenceChar = '';
      var fenceLen = 0;
      var li = 0;
      while (li < lines.length) {
        var line = lines[li];
        var fm = line.match(/^\s*(`{3,}|~{3,})/);
        if (fm) {
          var fRest = line.slice(fm[0].length);
          if (!inFence) {
            inFence = true;
            fenceChar = fm[1].charAt(0);
            fenceLen = fm[1].length;
          } else if (fm[1].charAt(0) === fenceChar && fm[1].length >= fenceLen && /^\s*$/.test(fRest)) {
            inFence = false;
          }
          li += 1;
          continue;
        }
        if (!inFence && line.indexOf('|') !== -1 && splitPipeRow(line).length >= 2) {
          var hdrCells = splitPipeRow(line);
          var hdrKeys = hdrCells.map(function (c) { return normalizeHeaderKey(plainCell(c)); });
          var nIdx = hdrKeys.indexOf('name');
          var vIdx = hdrKeys.indexOf('value');
          var looksLikeSettings = nIdx !== -1 && vIdx !== -1;
          var nextLine = li + 1 < lines.length ? lines[li + 1] : '';
          var hasPipeDelim = nextLine.indexOf('|') !== -1;
          var delimCells = hasPipeDelim ? splitPipeRow(nextLine) : [];
          var validDelim = hasPipeDelim && delimCells.length === hdrCells.length && isPipeDelimiterCells(delimCells);
          if (looksLikeSettings && validDelim) {
            li += 2;
            while (li < lines.length && lines[li].indexOf('|') !== -1) {
              var rowCells = splitPipeRow(lines[li]);
              if (rowCells.length !== hdrCells.length) {
                while (li < lines.length && lines[li].indexOf('|') !== -1) {
                  if (rowHasLockKey(splitPipeRow(lines[li]))) {
                    throw invalidLockError(noteLabel);
                  }
                  li += 1;
                }
                break;
              }
              var mdNameKey = normalizeLockKey(plainCell(rowCells[nIdx]));
              if (LOCK_KEYS[mdNameKey]) {
                var mdVal = rawCellText(rowCells[vIdx]);
                if (mdNameKey === 'password' || mdNameKey === '密码') {
                  if (!mdVal) throw invalidLockError(noteLabel);
                  hasLock = true;
                } else {
                  var mdBool = plainCell(rowCells[vIdx]);
                  if (TRUTHY_LOCK_RE.test(mdBool)) {
                    hasLock = true;
                  } else if (!FALSY_LOCK_RE.test(mdBool)) {
                    throw invalidLockError(noteLabel);
                  }
                }
              }
              li += 1;
            }
          } else if (looksLikeSettings) {
            li += 1;
            if (li < lines.length && isBareDelimiterLine(lines[li])) {
              li += 1;
            }
            while (li < lines.length && isPipeOrBareDelimLine(lines[li])) {
              if (!isBareDelimiterLine(lines[li]) && rowHasLockKey(splitPipeRow(lines[li]))) {
                throw invalidLockError(noteLabel);
              }
              li += 1;
            }
          } else {
            var skipDelim = hasPipeDelim && isPipeDelimiterCells(delimCells);
            var rowIdx = 0;
            while (li < lines.length && lines[li].indexOf('|') !== -1) {
              if (!(skipDelim && rowIdx === 1)) {
                var otherCells = splitPipeRow(lines[li]);
                if (LOCK_KEYS[normalizeLockKey(plainCell(otherCells[0]))]) {
                  throw invalidLockError(noteLabel);
                }
              }
              li += 1;
              rowIdx += 1;
            }
          }
          continue;
        }
        li += 1;
      }
    }

    return { hasLock: hasLock };
  }

  function processSingleNote(item) {
    var html = base64ToUtf8(item && item.htmlB64);
    var nativeMd = base64ToUtf8(item && item.nativeMdB64);
    var noteName = base64ToUtf8(item && item.nameB64);
    if (!html.trim()) {
      throw new Error('Empty HTML extracted from note');
    }
    var doc = new DOMParser().parseFromString(html, 'text/html');
    if (!doc || !doc.body) {
      throw new Error('Failed to parse note HTML document');
    }
    var htmlResult = createConverter(doc, html, nativeMd);

    var normNoteName = normalizeTitleForCompare(String(noteName || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim());
    var result = htmlResult;
    if (nativeMd && nativeMd.trim().length > 0) {
      var nativeStats = analyzeMarkdownStructure(nativeMd);
      var htmlStats = analyzeMarkdownStructure(htmlResult.markdown);
      var preferNative =
        nativeStats.fences > htmlStats.fences ||
        nativeStats.checklists > htmlStats.checklists ||
        nativeStats.quotes > htmlStats.quotes ||
        (nativeStats.headings > 0 && htmlStats.bold === 0 && nativeStats.bold > 0);
      if (preferNative) {
        var nativeResult = finalizeNativeMarkdown(
          nativeMd,
          doc,
          htmlResult.renderTable,
          htmlResult.imgToken,
          htmlResult.galleryRanges,
          normNoteName
        );
        if (nativeResult.imgCount === 0 && htmlResult.imgCount > 0) {
          var backfilled = extractImageBlocksWithAnchors(doc, htmlResult.imgToken);
          if (backfilled.imgCount === htmlResult.imgCount) {
            var filledLines = insertAnchoredBlocks(nativeResult.lines.slice(), backfilled.blocks, normNoteName);
            nativeResult.markdown = collapseBlankLinesOutsideCode(filledLines.join('\n'));
            nativeResult.imgCount = backfilled.imgCount;
          }
        }
        if (nativeResult.imgCount === htmlResult.imgCount) {
          result = nativeResult;
        }
      }
    }

    var finalMarkdown = ensureLeadingTitle(result.markdown, noteName);
    var lockState = inspectNoteLockState(doc, finalMarkdown, noteName);
    // Run sanitizeHtmlImages last so one DOMParser document serves conversion, table/image extraction, lock checks, and HTML cleanup.
    var sanitized = sanitizeHtmlImages(doc, htmlResult.imgToken);
    if (sanitized.imgCount !== htmlResult.imgCount) {
      throw new Error('Image placeholder count mismatch between HTML (' + sanitized.imgCount + ') and Markdown converter (' + htmlResult.imgCount + ')');
    }

    var mdCounts = countImagePlaceholders(finalMarkdown, htmlResult.imgToken);
    if (mdCounts.unique !== sanitized.imgCount || mdCounts.total !== sanitized.imgCount) {
      throw new Error('Image placeholder mismatch in final Markdown: unique=' + mdCounts.unique + ', total=' + mdCounts.total + ', html=' + sanitized.imgCount);
    }

    return {
      ok: true,
      okFlag: '1',
      hasLockFlag: lockState.hasLock ? '1' : '0',
      cleanHtmlB64: utf8ToBase64(sanitized.cleanHtml),
      markdownB64: utf8ToBase64(finalMarkdown),
      imgCount: sanitized.imgCount,
      imgToken: htmlResult.imgToken
    };
  }

  try {
    var input = JSON.parse(base64ToUtf8(window.IN));
    if (input && input.mode === 'batch') {
      var items = JSON.parse(base64ToUtf8(input.itemsB64 || '') || '[]');
      if (!Array.isArray(items)) {
        throw new Error('Invalid batch items payload');
      }
      var repoPrivate = String(input.repoPrivate || '0') === '1';
      var resultsBySlot = {};
      var lockedPublicSlot = '';
      for (var bi = 0; bi < items.length; bi += 1) {
        var rawItem = items[bi] || {};
        var slotKey = rawItem.slotKeyB64 ? base64ToUtf8(rawItem.slotKeyB64) : String(rawItem.slotKey || '');
        if (!slotKey) {
          throw new Error('Missing slotKey in batch item ' + bi);
        }
        var res;
        try {
          res = processSingleNote(rawItem);
        } catch (itemErr) {
          throw new Error('Failed to convert note (' + slotKey + '): ' + String((itemErr && itemErr.message) || itemErr));
        }
        resultsBySlot[slotKey] = res;
        if (!repoPrivate && res.hasLockFlag === '1' && !lockedPublicSlot) {
          lockedPublicSlot = slotKey;
        }
      }
      writeOutput({
        ok: true,
        okFlag: '1',
        lockedPublicSlot: lockedPublicSlot,
        resultsBySlot: resultsBySlot
      });
    } else {
      writeOutput(processSingleNote(input));
    }
  } catch (err) {
    writeOutput({
      ok: false,
      okFlag: '0',
      error: String((err && err.message) || err)
    });
  }
})();
