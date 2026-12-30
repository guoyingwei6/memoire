(function () {
  'use strict';

  var SHIFT_TABLE = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];
  var K_TABLE = new Uint32Array(64);
  for (var ki = 0; ki < 64; ki += 1) {
    K_TABLE[ki] = Math.floor(Math.abs(Math.sin(ki + 1)) * 4294967296) >>> 0;
  }

  var RESERVED_SECTION_SLUGS = {
    archive: true,
    tags: true,
    search: true,
    'search-json': true,
    'search.json': true,
    qr: true,
    settings: true,
    'feed-xml': true,
    'feed.xml': true,
    'rss-xml': true,
    'rss.xml': true,
    'atom.xml': true,
    '404.html': true,
    'robots-txt': true,
    'robots.txt': true,
    'sitemap-xml': true,
    'sitemap.xml': true
  };

  var MANAGED_IMG_RE = /^[0-9a-f]{32}\.(?:jpe?g|png|gif|webp)$/i;
  var MANAGED_ATT_RE = /^[0-9a-f]{32}\.[a-z0-9]+$/i;
  var TZ_OFFSET_RE = /(Z|[+-]\d{2}:?\d{2})$/i;
  var DATA_IMAGE_RE = /data:image\//i;
  var MOIRE_MEDIA_REF_RE = /moire-media:\/\/media\/([A-Za-z0-9._-]+)/g;
  var SAFE_SLUG_RE = /^[\p{L}\p{N}._~-]+$/u;

  function md5(str) {
    var bytes = new TextEncoder().encode(String(str));
    var bitLen = bytes.length * 8;
    var paddedLen = (((bytes.length + 8) >> 6) + 1) << 6;
    var buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;

    var view = new DataView(buf.buffer);
    view.setUint32(paddedLen - 8, bitLen >>> 0, true);
    view.setUint32(paddedLen - 4, Math.floor(bitLen / 4294967296) >>> 0, true);

    var a0 = 0x67452301;
    var b0 = 0xefcdab89;
    var c0 = 0x98badcfe;
    var d0 = 0x10325476;
    var m = new Uint32Array(16);

    for (var offset = 0; offset < paddedLen; offset += 64) {
      for (var w = 0; w < 16; w += 1) {
        m[w] = view.getUint32(offset + w * 4, true);
      }
      var a = a0;
      var b = b0;
      var c = c0;
      var d = d0;
      for (var i = 0; i < 64; i += 1) {
        var f;
        var g;
        if (i < 16) {
          f = (b & c) | (~b & d);
          g = i;
        } else if (i < 32) {
          f = (d & b) | (~d & c);
          g = (5 * i + 1) % 16;
        } else if (i < 48) {
          f = b ^ c ^ d;
          g = (3 * i + 5) % 16;
        } else {
          f = c ^ (b | ~d);
          g = (7 * i) % 16;
        }
        var temp = d;
        d = c;
        c = b;
        var sum = (a + (f >>> 0) + K_TABLE[i] + m[g]) >>> 0;
        var s = SHIFT_TABLE[i];
        var rot = ((sum << s) | (sum >>> (32 - s))) >>> 0;
        b = (b + rot) >>> 0;
        a = temp;
      }
      a0 = (a0 + a) >>> 0;
      b0 = (b0 + b) >>> 0;
      c0 = (c0 + c) >>> 0;
      d0 = (d0 + d) >>> 0;
    }

    var words = [a0, b0, c0, d0];
    var hex = '';
    for (var wi = 0; wi < 4; wi += 1) {
      var val = words[wi];
      for (var bi = 0; bi < 4; bi += 1) {
        var byte = (val >>> (bi * 8)) & 0xff;
        hex += (byte < 16 ? '0' : '') + byte.toString(16);
      }
    }
    return hex;
  }

  function deterministicUuid(seed) {
    var h = md5(seed);
    var v = '4' + h.slice(13, 16);
    var y = ((parseInt(h.charAt(16), 16) & 0x3) | 0x8).toString(16) + h.slice(17, 20);
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + v + '-' + y + '-' + h.slice(20, 32);
  }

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

  function decodeLines(b64) {
    var text = base64ToUtf8(b64);
    if (!text) return [];
    var rawLines = text.split(/\r?\n/);
    var out = [];
    for (var i = 0; i < rawLines.length; i += 1) {
      if (rawLines[i].length > 0) out.push(rawLines[i]);
    }
    return out;
  }

  function decodeMetaRecords(b64) {
    var text = base64ToUtf8(b64);
    if (!text) return [];
    var trimmed = text.replace(/^(?:\r?\n)+/, '');
    if (!trimmed) return [];
    if (trimmed.charAt(0) === '\u241e') {
      return trimmed.slice(1).split(/\r?\n\u241e/).filter(function (rec) { return rec.length > 0; });
    }
    if (trimmed.charAt(0) === '\u001e') {
      return trimmed.slice(1).split(/\r?\n\u001e/).filter(function (rec) { return rec.length > 0; });
    }
    if (trimmed.indexOf('\u001e') !== -1) {
      return trimmed.split('\u001e').filter(function (rec) { return rec.length > 0; });
    }
    return trimmed.split(/\r?\n/).filter(function (rec) { return rec.length > 0; });
  }

  function decodeBlobJson(sha, respB64, label) {
    if (!sha) return null;
    var raw = base64ToUtf8(respB64);
    if (!raw.trim()) {
      throw new Error('Empty Git blob response for ' + label + ' (sha=' + sha + ')');
    }
    var resp;
    try {
      resp = JSON.parse(raw);
    } catch (err) {
      throw new Error('Invalid JSON in Git blob response for ' + label + ': ' + err.message);
    }
    if (!resp || typeof resp.content !== 'string') {
      var msg = resp && resp.message ? resp.message : 'missing base64 content';
      throw new Error('Failed to read Git blob for ' + label + ': ' + msg);
    }
    var decoded = base64ToUtf8(resp.content);
    try {
      return JSON.parse(decoded);
    } catch (err) {
      throw new Error('Corrupt JSON in ' + label + ': ' + err.message);
    }
  }

  function assertSafeSectionKey(key, rawLabel) {
    if (!key || key === '.' || key === '..' || key.indexOf('/') !== -1 || key.indexOf('\\') !== -1) {
      throw new Error('Unsafe section folder key "' + key + '" from "' + rawLabel + '"');
    }
    return key;
  }

  function normalizeFolderKey(value) {
    var key = String(value || '')
      .normalize('NFC')
      .trim()
      .toLocaleLowerCase()
      .replace(/[\s_]+/gu, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    if (key === '.' || key === '..' || key.indexOf('/') !== -1 || key.indexOf('\\') !== -1) {
      throw new Error('Unsafe normalized folder key "' + key + '" from "' + value + '"');
    }
    return key;
  }

  function slugify(value) {
    var normalized = String(value || '')
      .normalize('NFKC')
      .trim()
      .replace(/([\p{Ll}\p{Nd}])(\p{Lu}+)/gu, '$1-$2')
      .toLowerCase()
      .replace(/^_+/, '')
      .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
      .replace(/^-+|-+$/g, '');
    return normalized || 'untitled';
  }

  function normalizeHeaderKey(value) {
    return String(value || '').trim().toLowerCase().replace(/[^a-z]/g, '');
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

  function decodeEntities(value) {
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

  function inlineText(html) {
    return decodeEntities(stripTags(String(html || ''))).replace(/\s+/g, ' ').trim();
  }

  function toUtcIso(isoStr) {
    var raw = String(isoStr || '').trim();
    if (!raw) throw new Error('Missing ISO timestamp');
    if (!TZ_OFFSET_RE.test(raw)) {
      throw new Error('ISO timestamp missing timezone offset: ' + raw);
    }
    var normalized = raw.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    var parsed = new Date(normalized);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error('Invalid ISO timestamp: ' + raw);
    }
    return parsed.toISOString();
  }

  function toEpochSeconds(isoStr) {
    return Math.floor(Date.parse(isoStr) / 1000);
  }

  function sameTimestampSecond(isoA, isoB) {
    var secA = toEpochSeconds(isoA);
    var secB = toEpochSeconds(isoB);
    if (!Number.isFinite(secA) || !Number.isFinite(secB)) return false;
    return secA === secB;
  }

  function parsePinned(raw) {
    return /^(1|true|yes|是)$/i.test(String(raw || '').trim());
  }

  function parseTags(raw) {
    var text = String(raw || '').trim();
    if (!text) return [];
    var parts = text.split(/[\r\n,]+/);
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < parts.length; i += 1) {
      var clean = parts[i].trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim();
      if (!clean || seen[clean]) continue;
      seen[clean] = true;
      out.push(clean);
    }
    return out;
  }

  function sameTags(a, b) {
    var listA = Array.isArray(a) ? a : [];
    var listB = Array.isArray(b) ? b : [];
    if (listA.length !== listB.length) return false;
    var normA = listA.map(function (t) { return String(t || '').trim().replace(/^#+/, ''); }).sort();
    var normB = listB.map(function (t) { return String(t || '').trim().replace(/^#+/, ''); }).sort();
    for (var i = 0; i < normA.length; i += 1) {
      if (normA[i] !== normB[i]) return false;
    }
    return true;
  }

  function isDraftName(name) {
    return String(name || '').trim().charAt(0) === '_';
  }

  function isIndexName(name) {
    return String(name || '').trim().toLowerCase() === 'index';
  }

  function assertSafeFileName(fileName, re, label) {
    if (!fileName || fileName.indexOf('/') !== -1 || fileName.indexOf('\\') !== -1 || fileName.indexOf('..') !== -1 || !re.test(fileName)) {
      throw new Error('Unsafe or invalid ' + label + ' filename: ' + fileName);
    }
  }

  function extractAllowedSections(rootHtml) {
    var allowed = Object.create(null);
    var allowedList = [];
    var menuTableCount = 0;
    var tableMatches = String(rootHtml || '').match(/<table\b[\s\S]*?<\/table>/gi) || [];

    for (var t = 0; t < tableMatches.length; t += 1) {
      var table = tableMatches[t];
      var trMatches = [];
      var trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
      var trm;
      while ((trm = trRe.exec(table)) !== null) {
        var cells = [];
        var cellRe = /<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi;
        var cm;
        while ((cm = cellRe.exec(trm[1])) !== null) {
          cells.push(cm[1]);
        }
        if (cells.length) trMatches.push(cells);
      }
      if (trMatches.length < 2) continue;
      var header = trMatches[0].map(function (cell) {
        return normalizeHeaderKey(inlineText(cell));
      });
      var menuIndex = header.indexOf('menu');
      var urlIndex = -1;
      for (var hi = 0; hi < header.length; hi += 1) {
        if (header[hi] === 'url' || header[hi] === 'link') {
          urlIndex = hi;
          break;
        }
      }
      if (menuIndex === -1 || urlIndex === -1) continue;
      menuTableCount += 1;

      for (var r = 1; r < trMatches.length; r += 1) {
        var rawCell = String(trMatches[r][urlIndex] || '');
        var hrefMatch = rawCell.match(/<a\b[^>]*\bhref=(["']?)([^"'\s>]+)\1/i);
        var url = (hrefMatch ? hrefMatch[2] : inlineText(rawCell)).trim();
        if (url.charAt(0) !== '/') continue;
        if (/\/{2,}/.test(url) || url.indexOf('\\') !== -1 || /[\s?#]/.test(url)) continue;
        var rawSegments = url.split('/').filter(Boolean);
        if (!rawSegments.length) continue;
        var segments = [];
        var badSegment = false;
        for (var si = 0; si < rawSegments.length; si += 1) {
          var decodedSeg;
          try {
            decodedSeg = decodeURIComponent(rawSegments[si]);
          } catch (_err) {
            badSegment = true;
            break;
          }
          if (!decodedSeg || decodedSeg === '.' || decodedSeg === '..' || decodedSeg.indexOf('/') !== -1 || decodedSeg.indexOf('\\') !== -1) {
            badSegment = true;
            break;
          }
          segments.push(decodedSeg);
        }
        if (badSegment) continue;
        var firstSeg = segments[0];
        var firstKey = assertSafeSectionKey(normalizeFolderKey(firstSeg), firstSeg);
        if (RESERVED_SECTION_SLUGS[firstKey]) continue;
        if (!allowed[firstKey]) {
          allowed[firstKey] = true;
          allowedList.push(firstKey);
        }
      }
    }

    if (menuTableCount !== 1 || allowedList.length === 0) {
      throw new Error('Root index must contain exactly one valid menu table with at least one public section link (found tables=' + menuTableCount + ', sections=' + allowedList.length + ').');
    }
    return { allowed: allowed, allowedList: allowedList };
  }

  function isValidCustomSlug(val) {
    return Boolean(val) && val.charAt(0) !== '.' && SAFE_SLUG_RE.test(val);
  }

  function extractCustomSlugFromBody(html, markdown) {
    var tableMatches = String(html || '').match(/<table\b[\s\S]*?<\/table>/gi) || [];
    for (var t = 0; t < tableMatches.length; t += 1) {
      var rows = [];
      var trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
      var trm;
      while ((trm = trRe.exec(tableMatches[t])) !== null) {
        var cells = [];
        var cellRe = /<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi;
        var cm;
        while ((cm = cellRe.exec(trm[1])) !== null) {
          cells.push(cm[1]);
        }
        if (cells.length) rows.push(cells);
      }
      if (rows.length < 2) continue;
      var header = rows[0].map(function (c) { return normalizeHeaderKey(plainCell(c)); });
      var nameIndex = header.indexOf('name');
      var valueIndex = header.indexOf('value');
      if (nameIndex === -1 || valueIndex === -1) continue;
      for (var r = 1; r < rows.length; r += 1) {
        if (rows[r].length !== rows[0].length) break;
        if (normalizeHeaderKey(plainCell(rows[r][nameIndex])) === 'slug') {
          var val = inlineText(rows[r][valueIndex]).normalize('NFC');
          if (isValidCustomSlug(val)) return val;
        }
      }
    }

    if (typeof markdown === 'string' && markdown.trim()) {
      var lines = markdown.split(/\r?\n/);
      var inFence = false;
      var fenceChar = '';
      var fenceLen = 0;
      var i = 0;
      while (i < lines.length) {
        var line = lines[i];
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
          i += 1;
          continue;
        }
        if (!inFence && line.indexOf('|') !== -1 && splitPipeRow(line).length >= 2) {
          var hdrCells = splitPipeRow(line);
          var hdr = hdrCells.map(function (c) { return normalizeHeaderKey(plainCell(c)); });
          var nIdx = hdr.indexOf('name');
          var vIdx = hdr.indexOf('value');
          var nextLine = i + 1 < lines.length ? lines[i + 1] : '';
          var delimCells = nextLine.indexOf('|') !== -1 ? splitPipeRow(nextLine) : [];
          if (nIdx !== -1 && vIdx !== -1 && delimCells.length === hdrCells.length && isPipeDelimiterCells(delimCells)) {
            i += 2;
            while (i < lines.length && lines[i].indexOf('|') !== -1) {
              var rowCells = splitPipeRow(lines[i]);
              if (rowCells.length !== hdrCells.length) break;
              if (normalizeHeaderKey(plainCell(rowCells[nIdx])) === 'slug') {
                var mdVal = String(rowCells[vIdx] || '').trim().normalize('NFC');
                if (isValidCustomSlug(mdVal)) return mdVal;
              }
              i += 1;
            }
            continue;
          }
        }
        i += 1;
      }
    }
    return '';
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

  function normalizeLockKey(value) {
    return String(value || '').trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  }

  function rawCellText(value) {
    return decodeEntities(stripTags(String(value || ''))).trim();
  }

  function plainCell(value) {
    return decodeEntities(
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

  function inspectNoteLockState(html, markdown, noteLabel) {
    var hasLock = false;
    var tableMatches = String(html || '').match(/<table\b[\s\S]*?<\/table>/gi) || [];
    for (var t = 0; t < tableMatches.length; t += 1) {
      var rows = [];
      var trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
      var trm;
      while ((trm = trRe.exec(tableMatches[t])) !== null) {
        var cells = [];
        var cellRe = /<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi;
        var cm;
        while ((cm = cellRe.exec(trm[1])) !== null) {
          cells.push(rawCellText(cm[1]));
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

  function notePrimaryKey(id) {
    var match = String(id || '').match(/\/p(\d+)$/);
    return match ? Number(match[1]) : null;
  }

  function routeKeyForNote(note) {
    if (note && note.uuid) return String(note.uuid);
    var pk = notePrimaryKey(note && note.id);
    if (pk !== null) return 'p' + pk;
    return slugify(note && note.name);
  }

  function stripInlineCodeSpans(line) {
    var s = String(line || '');
    var out = '';
    var i = 0;
    while (i < s.length) {
      if (s.charAt(i) === '`') {
        var tickEnd = i;
        while (tickEnd < s.length && s.charAt(tickEnd) === '`') tickEnd += 1;
        var tickRun = s.slice(i, tickEnd);
        var closeIdx = s.indexOf(tickRun, tickEnd);
        if (closeIdx !== -1) {
          i = closeIdx + tickRun.length;
          continue;
        }
        out += tickRun;
        i = tickEnd;
        continue;
      }
      out += s.charAt(i);
      i += 1;
    }
    return out;
  }

  function scanHtmlImages(html, onSrc) {
    var srcText = String(html || '').replace(/<(pre|code)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
    var imgRe = /<img\b[^>]*>/gi;
    var im;
    while ((im = imgRe.exec(srcText)) !== null) {
      var srcMatch = im[0].match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
      if (srcMatch) {
        onSrc(String(srcMatch[1] || srcMatch[2] || srcMatch[3] || '').trim());
      }
    }
  }

  function scanMarkdownImages(md, onSrc) {
    var lines = String(md || '').split(/\r?\n/);
    var inFence = false;
    var fChar = '';
    var fLen = 0;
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
        continue;
      }
      if (inFence) continue;
      var cleaned = stripInlineCodeSpans(line);
      var mdImgRe = /!\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^\s"')]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
      var mm;
      while ((mm = mdImgRe.exec(cleaned)) !== null) {
        onSrc(String(mm[1] || mm[2] || '').trim());
      }
    }
  }

  function collectHtmlMediaRefs(html, outMap) {
    scanHtmlImages(html, function (src) {
      var m = src.match(/^moire-media:\/\/media\/([A-Za-z0-9._-]+)$/i);
      if (m) outMap[m[1]] = true;
    });
  }

  function collectMarkdownMediaRefs(md, outMap) {
    scanMarkdownImages(md, function (src) {
      var m = src.match(/^moire-media:\/\/media\/([A-Za-z0-9._-]+)$/i);
      if (m) outMap[m[1]] = true;
    });
  }

  function hasHtmlDataImage(html) {
    var found = false;
    scanHtmlImages(html, function (src) {
      if (DATA_IMAGE_RE.test(src)) found = true;
    });
    return found;
  }

  function hasMarkdownDataImage(md) {
    var found = false;
    scanMarkdownImages(md, function (src) {
      if (DATA_IMAGE_RE.test(src)) found = true;
    });
    return found;
  }

  function collectAttachmentRefs(note, outMap) {
    var atts = note && Array.isArray(note.attachments) ? note.attachments : [];
    for (var i = 0; i < atts.length; i += 1) {
      var mp = String((atts[i] && atts[i].mediaPath) || '');
      var m = mp.match(/^media\/attachments\/([A-Za-z0-9._-]+)$/);
      if (m) outMap[m[1]] = true;
    }
  }

  function allMediaPresent(note, remoteMedia, remoteAttachments) {
    var mediaRefs = Object.create(null);
    collectHtmlMediaRefs(note.body, mediaRefs);
    if (typeof note.markdown === 'string') {
      collectMarkdownMediaRefs(note.markdown, mediaRefs);
    }
    var mKeys = Object.keys(mediaRefs);
    for (var i = 0; i < mKeys.length; i += 1) {
      if (!remoteMedia[mKeys[i]]) return false;
    }

    var attRefs = Object.create(null);
    collectAttachmentRefs(note, attRefs);
    var aKeys = Object.keys(attRefs);
    for (var j = 0; j < aKeys.length; j += 1) {
      if (!remoteAttachments[aKeys[j]]) return false;
    }
    return true;
  }

  function canReuseNote(prev, cur, remoteMedia, remoteAttachments) {
    if (!prev || typeof prev.body !== 'string' || !prev.body.length) return false;
    if (hasHtmlDataImage(prev.body)) return false;
    if (typeof prev.markdown === 'string' && hasMarkdownDataImage(prev.markdown)) return false;
    var prevMod;
    try {
      prevMod = toUtcIso(prev.modified);
    } catch (_err) {
      return false;
    }
    if (!sameTimestampSecond(prevMod, cur.modifiedIso)) return false;
    if (String(prev.name || '') !== cur.name) return false;
    if (Boolean(prev.pinned) !== Boolean(cur.pinned)) return false;
    if (!sameTags(prev.tags, cur.tags)) return false;
    return allMediaPresent(prev, remoteMedia, remoteAttachments);
  }

  function attachmentKindFromExt(ext) {
    if (ext === 'pdf') return 'pdf';
    if (ext === 'm4a' || ext === 'mp3' || ext === 'aac' || ext === 'wav' || ext === 'ogg' || ext === 'oga') return 'audio';
    if (ext === 'mp4' || ext === 'm4v' || ext === 'mov' || ext === 'webm') return 'video';
    return 'file';
  }

  function mimeForAttachment(kind, ext) {
    if (ext === 'pdf') return 'application/pdf';
    if (ext === 'm4a') return 'audio/mp4';
    if (ext === 'mp3') return 'audio/mpeg';
    if (ext === 'aac') return 'audio/aac';
    if (ext === 'wav') return 'audio/wav';
    if (ext === 'ogg' || ext === 'oga') return 'audio/ogg';
    if (ext === 'mp4' || ext === 'm4v') return 'video/mp4';
    if (ext === 'mov') return 'video/quicktime';
    if (ext === 'webm') return 'video/webm';
    if (ext === 'zip') return 'application/zip';
    if (ext === 'csv') return 'text/csv';
    if (ext === 'txt') return 'text/plain';
    if (ext === 'doc') return 'application/msword';
    if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (ext === 'xls') return 'application/vnd.ms-excel';
    if (ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (ext === 'ppt') return 'application/vnd.ms-powerpoint';
    if (ext === 'pptx') return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    if (kind === 'pdf') return 'application/pdf';
    if (kind === 'audio') return 'audio/mp4';
    if (kind === 'video') return 'video/mp4';
    return 'application/octet-stream';
  }

  function sanitizeFilename(value, ext) {
    var clean = String(value || '').normalize('NFKC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim();
    if (!clean) clean = 'attachment';
    if (ext && clean.toLowerCase().slice(-(ext.length + 1)) !== '.' + ext) {
      clean += '.' + ext;
    }
    return clean;
  }

  function sortObjectKeys(obj) {
    var out = {};
    var keys = Object.keys(obj).sort();
    for (var i = 0; i < keys.length; i += 1) {
      out[keys[i]] = obj[keys[i]];
    }
    return out;
  }

  function canonicalSnapshotJson(snap) {
    if (!snap) return '';
    return JSON.stringify({
      root: snap.root || null,
      sections: snap.sections || []
    });
  }

  function canonicalRoutesJson(routesObj) {
    if (!routesObj || typeof routesObj !== 'object') return '';
    var notes = routesObj.notes && typeof routesObj.notes === 'object' ? routesObj.notes : {};
    var sorted = {};
    var keys = Object.keys(notes).sort();
    for (var i = 0; i < keys.length; i += 1) {
      var rec = notes[keys[i]] || {};
      var aliases = Array.isArray(rec.aliases) ? rec.aliases.slice().sort() : [];
      sorted[keys[i]] = { route: String(rec.route || ''), aliases: aliases };
    }
    return JSON.stringify({ version: 1, notes: sorted });
  }

  function indexTree(input) {
    var raw = base64ToUtf8(input.remoteTreeB64);
    if (!raw.trim()) {
      throw new Error('Empty Git tree response');
    }
    var treeObj = JSON.parse(raw);
    if (!treeObj || !Array.isArray(treeObj.tree)) {
      throw new Error('Invalid Git tree response: ' + ((treeObj && treeObj.message) || 'missing tree array'));
    }
    if (treeObj.truncated === true) {
      throw new Error('Git tree response is truncated; aborting sync to prevent accidental deletion.');
    }

    var publicNotesSha = '';
    var noteRoutesSha = '';
    var remoteMedia = {};
    var remoteAttachments = {};

    for (var i = 0; i < treeObj.tree.length; i += 1) {
      var item = treeObj.tree[i];
      if (!item || item.type !== 'blob' || typeof item.path !== 'string') continue;
      var p = item.path;
      if (p === 'notes-export/public-notes.json') {
        publicNotesSha = item.sha || '';
      } else if (p === 'notes-export/note-routes.json') {
        noteRoutesSha = item.sha || '';
      } else if (p.indexOf('notes-export/media/attachments/') === 0) {
        var attName = p.slice('notes-export/media/attachments/'.length);
        if (attName && attName.indexOf('/') === -1 && attName !== '.gitkeep') {
          remoteAttachments[attName] = item.sha || '';
        }
      } else if (p.indexOf('notes-export/media/') === 0) {
        var mediaName = p.slice('notes-export/media/'.length);
        if (mediaName && mediaName.indexOf('/') === -1 && mediaName !== '.gitkeep') {
          remoteMedia[mediaName] = item.sha || '';
        }
      }
    }

    var repoPrivateFlag = '0';
    if (input.repoMetaB64) {
      var repoMetaRaw = base64ToUtf8(input.repoMetaB64);
      if (repoMetaRaw.trim()) {
        var repoMeta = JSON.parse(repoMetaRaw);
        var vis = String((repoMeta && repoMeta.visibility) || '').trim().toLowerCase();
        var privVal = repoMeta && repoMeta.private;
        var privText = String(privVal === undefined || privVal === null ? '' : privVal).trim();
        if (privVal === true || privVal === 1 || /^(true|1|yes|是)$/i.test(privText) || vis === 'private' || vis === 'internal') {
          repoPrivateFlag = '1';
        }
      }
    }

    return {
      ok: true,
      okFlag: '1',
      repoPrivateFlag: repoPrivateFlag,
      publicNotesSha: publicNotesSha,
      noteRoutesSha: noteRoutesSha,
      treeIndexB64: utf8ToBase64(JSON.stringify({
        remoteMedia: remoteMedia,
        remoteAttachments: remoteAttachments
      }))
    };
  }

  function parseMetaLine(line) {
    var rec = String(line || '');
    if (rec.charAt(0) === '\u241e' || rec.charAt(0) === '\u001e') {
      rec = rec.slice(1);
    }
    var isCompactUs = rec.indexOf('\u241f') !== -1;
    var isRawUs = !isCompactUs && rec.indexOf('\u001f') !== -1;
    if (isCompactUs || isRawUs) {
      var sep = isCompactUs ? '\u241f' : '\u001f';
      var cp = rec.split(sep);
      if (cp.length !== 7) {
        throw new Error('Invalid compact note metadata row field count: ' + cp.length);
      }
      var cIdx = Number(cp[0]);
      if (!Number.isInteger(cIdx) || cIdx < 1) {
        throw new Error('Invalid note RepeatIndex: ' + cp[0]);
      }
      var cName = String(cp[1] || '').trim();
      var cFolder = String(cp[2] || '').trim();
      var cCreatedIso = toUtcIso(cp[3]);
      var cModifiedIso = toUtcIso(cp[4]);
      var cPinned = parsePinned(cp[5]);
      var cTags = parseTags(cp[6]);
      return {
        idx: cIdx,
        name: cName,
        nameB64: utf8ToBase64(cName),
        folder: cFolder,
        createdIso: cCreatedIso,
        modifiedIso: cModifiedIso,
        pinned: cPinned,
        tags: cTags,
        tagsB64: utf8ToBase64(cTags.join('\n'))
      };
    }

    var parts = rec.split('|');
    if (parts.length !== 7) {
      throw new Error('Invalid note metadata row field count: ' + parts.length);
    }
    var idx = Number(parts[0]);
    if (!Number.isInteger(idx) || idx < 1) {
      throw new Error('Invalid note RepeatIndex: ' + parts[0]);
    }
    var name = base64ToUtf8(parts[1]).trim();
    var folder = base64ToUtf8(parts[2]).trim();
    var createdIso = toUtcIso(base64ToUtf8(parts[3]));
    var modifiedIso = toUtcIso(base64ToUtf8(parts[4]));
    var pinned = parsePinned(base64ToUtf8(parts[5]));
    var tags = parseTags(base64ToUtf8(parts[6]));
    return {
      idx: idx,
      name: name,
      nameB64: utf8ToBase64(name),
      folder: folder,
      createdIso: createdIso,
      modifiedIso: modifiedIso,
      pinned: pinned,
      tags: tags,
      tagsB64: utf8ToBase64(tags.join('\n'))
    };
  }

  function localFingerprint(input) {
    var targetKey = base64ToUtf8(input.targetKeyB64);
    var rootFolderName = base64ToUtf8(input.rootFolderNameB64).trim();
    if (!rootFolderName) {
      throw new Error('Missing root_folder configuration');
    }
    var rootFolderKey = assertSafeSectionKey(normalizeFolderKey(rootFolderName), rootFolderName);
    var rootIndexHtml = base64ToUtf8(input.rootIndexHtmlB64);
    var allowInfo = extractAllowedSections(rootIndexHtml);
    var allowed = allowInfo.allowed;

    var rootMetaLines = decodeMetaRecords(input.rootIndexMetaB64);
    if (rootMetaLines.length !== 1) {
      throw new Error('Expected exactly 1 root index metadata row, got ' + rootMetaLines.length);
    }
    var rootCur = parseMetaLine(rootMetaLines[0]);
    if (!isIndexName(rootCur.name)) {
      throw new Error('Root index note name mismatch: ' + rootCur.name);
    }
    if (rootCur.folder.toLocaleLowerCase() !== rootFolderName.toLocaleLowerCase()) {
      throw new Error('Root index note folder mismatch: expected "' + rootFolderName + '", got "' + rootCur.folder + '"');
    }

    var allLines = decodeMetaRecords(input.allNotesMetaB64);
    var folderNameByKey = Object.create(null);
    var notesBySectionKey = Object.create(null);

    for (var i = 0; i < allLines.length; i += 1) {
      var meta = parseMetaLine(allLines[i]);
      if (!meta.folder || !meta.name) continue;
      if (meta.folder.charAt(0) === '_') continue;
      if (meta.folder === '.' || meta.folder === '..' || meta.folder.indexOf('/') !== -1 || meta.folder.indexOf('\\') !== -1) continue;
      var fKey = normalizeFolderKey(meta.folder);
      if (!fKey || fKey === rootFolderKey) continue;
      if (!allowed[fKey]) continue;

      if (!folderNameByKey[fKey]) {
        folderNameByKey[fKey] = meta.folder;
        notesBySectionKey[fKey] = [];
      } else if (folderNameByKey[fKey] !== meta.folder) {
        throw new Error('Ambiguous section folders share normalized key "' + fKey + '": "' + folderNameByKey[fKey] + '" and "' + meta.folder + '"');
      }

      if (isDraftName(meta.name)) continue;
      notesBySectionKey[fKey].push(meta);
    }

    var sectionKeys = Object.keys(folderNameByKey).sort(function (a, b) {
      return folderNameByKey[a].localeCompare(folderNameByKey[b]);
    });
    var sectionsFp = [];
    var publishableCount = 0;
    for (var ski = 0; ski < sectionKeys.length; ski += 1) {
      var sKey = sectionKeys[ski];
      var secNotes = notesBySectionKey[sKey];
      if (!secNotes.length) continue;
      secNotes.sort(function (a, b) {
        var aC = toEpochSeconds(a.createdIso);
        var bC = toEpochSeconds(b.createdIso);
        if (aC !== bC) return aC < bC ? -1 : 1;
        if (a.name !== b.name) return a.name < b.name ? -1 : 1;
        var aM = toEpochSeconds(a.modifiedIso);
        var bM = toEpochSeconds(b.modifiedIso);
        if (aM !== bM) return aM < bM ? -1 : 1;
        return a.idx - b.idx;
      });
      var noteRows = [];
      for (var nri = 0; nri < secNotes.length; nri += 1) {
        var nItem = secNotes[nri];
        noteRows.push([
          nItem.name,
          toEpochSeconds(nItem.createdIso),
          toEpochSeconds(nItem.modifiedIso),
          nItem.pinned ? 1 : 0,
          nItem.tags.slice().sort()
        ]);
        publishableCount += 1;
      }
      sectionsFp.push({
        key: sKey,
        name: folderNameByKey[sKey],
        notes: noteRows
      });
    }

    if (sectionsFp.length === 0 || publishableCount === 0) {
      throw new Error('Root index menu matched no publishable sections or notes (sections=' + sectionsFp.length + ', notes=' + publishableCount + '). Aborted to avoid overwriting remote snapshot.');
    }

    var fpMaterial = JSON.stringify({
      v: 1,
      target: targetKey,
      rootFolder: rootFolderName,
      allowedList: allowInfo.allowedList,
      root: {
        name: rootCur.name,
        folder: rootCur.folder,
        createdSec: toEpochSeconds(rootCur.createdIso),
        modifiedSec: toEpochSeconds(rootCur.modifiedIso),
        pinned: rootCur.pinned ? 1 : 0,
        tags: rootCur.tags.slice().sort(),
        htmlB64: String(input.rootIndexHtmlB64 || ''),
        mdB64: String(input.rootIndexNativeMdB64 || '')
      },
      sections: sectionsFp
    });

    return {
      ok: true,
      okFlag: '1',
      fpMaterialB64: utf8ToBase64(fpMaterial)
    };
  }

  function planSections(input) {
    var rootFolderName = base64ToUtf8(input.rootFolderNameB64).trim();
    if (!rootFolderName) {
      throw new Error('Missing root_folder configuration');
    }
    var rootFolderKey = assertSafeSectionKey(normalizeFolderKey(rootFolderName), rootFolderName);
    var rootIndexHtml = base64ToUtf8(input.rootIndexHtmlB64);
    var treeIndex = JSON.parse(base64ToUtf8(input.treeIndexB64));
    var remoteMedia = treeIndex.remoteMedia || {};
    var remoteAttachments = treeIndex.remoteAttachments || {};

    var publicNotesSha = String(input.publicNotesSha || '').trim();
    var noteRoutesSha = String(input.noteRoutesSha || '').trim();
    var prevSnapshot = decodeBlobJson(publicNotesSha, input.publicNotesRespB64, 'notes-export/public-notes.json');
    var prevRoutes = decodeBlobJson(noteRoutesSha, input.noteRoutesRespB64, 'notes-export/note-routes.json') || { version: 1, notes: {} };

    var allowInfo = extractAllowedSections(rootIndexHtml);
    var allowed = allowInfo.allowed;

    var rootMetaLines = decodeMetaRecords(input.rootIndexMetaB64);
    if (rootMetaLines.length !== 1) {
      throw new Error('Expected exactly 1 root index metadata row, got ' + rootMetaLines.length);
    }
    var rootCur = parseMetaLine(rootMetaLines[0]);
    if (!isIndexName(rootCur.name)) {
      throw new Error('Root index note name mismatch: ' + rootCur.name);
    }
    if (rootCur.folder.toLocaleLowerCase() !== rootFolderName.toLocaleLowerCase()) {
      throw new Error('Root index note folder mismatch: expected "' + rootFolderName + '", got "' + rootCur.folder + '"');
    }

    var allLines = decodeMetaRecords(input.allNotesMetaB64);
    var folderNameByKey = Object.create(null);
    var notesBySectionKey = Object.create(null);

    for (var i = 0; i < allLines.length; i += 1) {
      var meta = parseMetaLine(allLines[i]);
      if (!meta.folder || !meta.name) continue;
      if (meta.folder.charAt(0) === '_') continue;
      if (meta.folder === '.' || meta.folder === '..' || meta.folder.indexOf('/') !== -1 || meta.folder.indexOf('\\') !== -1) continue;
      var fKey = normalizeFolderKey(meta.folder);
      if (!fKey || fKey === rootFolderKey) continue;
      if (!allowed[fKey]) continue;

      if (!folderNameByKey[fKey]) {
        folderNameByKey[fKey] = meta.folder;
        notesBySectionKey[fKey] = [];
      } else if (folderNameByKey[fKey] !== meta.folder) {
        throw new Error('Ambiguous section folders share normalized key "' + fKey + '": "' + folderNameByKey[fKey] + '" and "' + meta.folder + '"');
      }

      if (isDraftName(meta.name)) continue;
      notesBySectionKey[fKey].push(meta);
    }

    var isRepoPrivate = String(input.repoPrivate || '0') === '1';

    // Build previous note indices for matching and id/uuid preservation
    var prevRootNote = prevSnapshot && prevSnapshot.root && Array.isArray(prevSnapshot.root.notes)
      ? prevSnapshot.root.notes[0] || null
      : null;
    var prevKnownSections = Object.create(null);
    var prevSectionIdByKey = Object.create(null);
    var prevNonEmptySections = [];
    var prevTripleMap = Object.create(null);
    var prevTripleCount = Object.create(null);
    var prevCreatedMap = Object.create(null);
    var prevPublicCount = 0;

    if (prevSnapshot && Array.isArray(prevSnapshot.sections)) {
      for (var ps = 0; ps < prevSnapshot.sections.length; ps += 1) {
        var sec = prevSnapshot.sections[ps];
        if (!sec || !sec.name) continue;
        var sKey = normalizeFolderKey(sec.name);
        if (sec.id) prevSectionIdByKey[sKey] = sec.id;
        var sNotes = Array.isArray(sec.notes) ? sec.notes : [];
        var visibleInPrev = 0;
        for (var pn = 0; pn < sNotes.length; pn += 1) {
          var pNote = sNotes[pn];
          if (!pNote || isDraftName(pNote.name)) continue;
          visibleInPrev += 1;
          prevPublicCount += 1;
          var pCreated;
          try {
            pCreated = toUtcIso(pNote.created);
          } catch (_e) {
            continue;
          }
          var pCreatedSec = String(toEpochSeconds(pCreated));
          var rec = { sectionKey: sKey, sectionName: sec.name, noteIdx: pn, note: pNote };
          var tripleKey = sKey + '\x1f' + pCreatedSec + '\x1f' + String(pNote.name || '');
          prevTripleCount[tripleKey] = (prevTripleCount[tripleKey] || 0) + 1;
          if (!prevTripleMap[tripleKey]) prevTripleMap[tripleKey] = rec;
          if (!prevCreatedMap[pCreatedSec]) prevCreatedMap[pCreatedSec] = [];
          prevCreatedMap[pCreatedSec].push(rec);
        }
        if (visibleInPrev > 0) {
          prevKnownSections[sKey] = true;
          prevNonEmptySections.push({ key: sKey, name: sec.name });
        }
      }
    }

    var usedPrevKeys = Object.create(null);
    function prevUid(rec) {
      return rec.sectionKey + ':' + rec.noteIdx;
    }

    var todoNotes = [];
    var prevRootCreatedIso = '';
    if (prevRootNote && prevRootNote.created) {
      try {
        prevRootCreatedIso = toUtcIso(prevRootNote.created);
      } catch (_e) {
        prevRootCreatedIso = '';
      }
    }
    var isStarterOrForeignRoot = !prevSnapshot ||
      prevSnapshot.exporter !== 'shortcuts-cherri' ||
      !prevSnapshot.root ||
      normalizeFolderKey(prevSnapshot.root.name || '') !== rootFolderKey ||
      !prevRootNote ||
      !prevRootCreatedIso ||
      !sameTimestampSecond(prevRootCreatedIso, rootCur.createdIso);
    if (!isStarterOrForeignRoot && prevRootNote && prevRootNote.modified) {
      var prevRootModIso = toUtcIso(prevRootNote.modified);
      if (toEpochSeconds(rootCur.modifiedIso) < toEpochSeconds(prevRootModIso)) {
        throw new Error('Local root index note "' + rootCur.name + '" modified time (' + rootCur.modifiedIso + ') is older than remote (' + prevRootModIso + '). Wait for iCloud sync to finish and retry.');
      }
    }
    var rootReuse = !isStarterOrForeignRoot && canReuseNote(prevRootNote, rootCur, remoteMedia, remoteAttachments);
    if (rootReuse && prevRootNote) {
      var rootLock = inspectNoteLockState(prevRootNote.body, prevRootNote.markdown, rootCur.name);
      if (!isRepoPrivate && rootLock.hasLock) {
        throw new Error('Repository is Public, but note "' + rootCur.name + '" uses password/lock settings. Make your GitHub repository Private before syncing locked notes.');
      }
    }
    var rootPlan = {
      slotKey: '__root__',
      sectionKey: '__root__',
      source: 'root',
      idx: rootCur.idx,
      name: rootCur.name,
      createdIso: rootCur.createdIso,
      modifiedIso: rootCur.modifiedIso,
      pinned: rootCur.pinned,
      tags: rootCur.tags,
      isReused: rootReuse,
      prevRef: prevRootNote ? { type: 'root', index: 0 } : null,
      matchedId: prevRootNote && prevRootNote.id ? prevRootNote.id : '',
      matchedUuid: prevRootNote && prevRootNote.uuid ? prevRootNote.uuid : ''
    };
    if (!rootReuse) {
      todoNotes.push({
        source: 'root',
        idx: rootCur.idx,
        slotKey: '__root__',
        sectionKey: '__root__',
        nameB64: rootCur.nameB64,
        createdIso: rootCur.createdIso,
        modifiedIso: rootCur.modifiedIso,
        pinned: rootCur.pinned ? '1' : '0',
        tagsB64: rootCur.tagsB64
      });
    }

    var sectionKeys = Object.keys(folderNameByKey).sort(function (a, b) {
      return folderNameByKey[a].localeCompare(folderNameByKey[b]);
    });

    // Pass 1: exact (sectionKey, createdSec, name) match
    var flatCur = [];
    for (var sk = 0; sk < sectionKeys.length; sk += 1) {
      var curKey = sectionKeys[sk];
      var secNotes = notesBySectionKey[curKey];
      secNotes.sort(function (a, b) {
        var aM = toEpochSeconds(a.modifiedIso);
        var bM = toEpochSeconds(b.modifiedIso);
        if (aM !== bM) return aM < bM ? 1 : -1;
        return a.name.localeCompare(b.name);
      });
      for (var ni = 0; ni < secNotes.length; ni += 1) {
        var curNote = secNotes[ni];
        var tKey = curKey + '\x1f' + String(toEpochSeconds(curNote.createdIso)) + '\x1f' + curNote.name;
        var matched = null;
        if (prevTripleCount[tKey] === 1 && !usedPrevKeys[prevUid(prevTripleMap[tKey])]) {
          matched = prevTripleMap[tKey];
          usedPrevKeys[prevUid(matched)] = true;
        }
        flatCur.push({
          sectionKey: curKey,
          sectionName: folderNameByKey[curKey],
          slotKey: curKey + ':' + ni,
          cur: curNote,
          matched: matched
        });
      }
    }

    // Pass 2: unique createdSec match (tracks renames & section moves)
    var unmatchedCreatedCount = Object.create(null);
    for (var fc = 0; fc < flatCur.length; fc += 1) {
      if (!flatCur[fc].matched) {
        var cSec = String(toEpochSeconds(flatCur[fc].cur.createdIso));
        unmatchedCreatedCount[cSec] = (unmatchedCreatedCount[cSec] || 0) + 1;
      }
    }
    for (var fc2 = 0; fc2 < flatCur.length; fc2 += 1) {
      var item = flatCur[fc2];
      if (item.matched) continue;
      var secKey = String(toEpochSeconds(item.cur.createdIso));
      if (unmatchedCreatedCount[secKey] !== 1) continue;
      var candidates = (prevCreatedMap[secKey] || []).filter(function (rec) {
        return !usedPrevKeys[prevUid(rec)];
      });
      if (candidates.length === 1) {
        item.matched = candidates[0];
        usedPrevKeys[prevUid(candidates[0])] = true;
      }
    }

    var plannedSections = [];
    var sectionMap = Object.create(null);
    for (var sIdx = 0; sIdx < sectionKeys.length; sIdx += 1) {
      var key = sectionKeys[sIdx];
      if (!notesBySectionKey[key] || notesBySectionKey[key].length === 0) continue;
      var secObj = {
        key: key,
        name: folderNameByKey[key],
        id: prevSectionIdByKey[key] || '',
        notes: []
      };
      sectionMap[key] = secObj;
      plannedSections.push(secObj);
    }

    var newPublicCount = 0;
    var activeCountByKey = Object.create(null);
    for (var fi = 0; fi < flatCur.length; fi += 1) {
      var entry = flatCur[fi];
      var prevNote = entry.matched ? entry.matched.note : null;
      if (prevNote && prevNote.modified) {
        var prevModIso = toUtcIso(prevNote.modified);
        if (toEpochSeconds(entry.cur.modifiedIso) < toEpochSeconds(prevModIso)) {
          throw new Error('Local note "' + entry.cur.name + '" modified time (' + entry.cur.modifiedIso + ') is older than remote (' + prevModIso + '). Wait for iCloud sync to finish and retry.');
        }
      }
      var isReused = canReuseNote(prevNote, entry.cur, remoteMedia, remoteAttachments);
      if (isReused && prevNote) {
        var reusedLock = inspectNoteLockState(prevNote.body, prevNote.markdown, entry.cur.name);
        if (!isRepoPrivate && reusedLock.hasLock) {
          throw new Error('Repository is Public, but note "' + entry.cur.name + '" uses password/lock settings. Make your GitHub repository Private before syncing locked notes.');
        }
      }
      var planItem = {
        slotKey: entry.slotKey,
        sectionKey: entry.sectionKey,
        source: 'all',
        idx: entry.cur.idx,
        name: entry.cur.name,
        createdIso: entry.cur.createdIso,
        modifiedIso: entry.cur.modifiedIso,
        pinned: entry.cur.pinned,
        tags: entry.cur.tags,
        isReused: isReused,
        prevRef: entry.matched
          ? { type: 'section', sectionKey: entry.matched.sectionKey, noteIdx: entry.matched.noteIdx }
          : null,
        matchedId: prevNote && prevNote.id ? prevNote.id : '',
        matchedUuid: prevNote && prevNote.uuid ? prevNote.uuid : ''
      };
      sectionMap[entry.sectionKey].notes.push(planItem);
      newPublicCount += 1;
      activeCountByKey[entry.sectionKey] = (activeCountByKey[entry.sectionKey] || 0) + 1;

      if (!isReused) {
        todoNotes.push({
          source: 'all',
          idx: entry.cur.idx,
          slotKey: entry.slotKey,
          sectionKey: entry.sectionKey,
          nameB64: entry.cur.nameB64,
          createdIso: entry.cur.createdIso,
          modifiedIso: entry.cur.modifiedIso,
          pinned: entry.cur.pinned ? '1' : '0',
          tagsB64: entry.cur.tagsB64
        });
      }
    }

    if (plannedSections.length === 0 || newPublicCount === 0) {
      throw new Error('Root index menu matched no publishable sections or notes (sections=' + plannedSections.length + ', notes=' + newPublicCount + '). Aborted to avoid overwriting remote snapshot.');
    }

    var disappeared = [];
    for (var ds = 0; ds < prevNonEmptySections.length; ds += 1) {
      var pSec = prevNonEmptySections[ds];
      if (!activeCountByKey[pSec.key]) {
        disappeared.push(pSec.name);
      }
    }

    var isFirstShortcutSync = isStarterOrForeignRoot;
    var addedSections = [];
    for (var asIdx = 0; asIdx < plannedSections.length; asIdx += 1) {
      var pSecItem = plannedSections[asIdx];
      if (isFirstShortcutSync || !prevKnownSections[pSecItem.key]) {
        addedSections.push(pSecItem);
      }
    }

    var confirmReasons = [];
    if (prevPublicCount >= 2 && newPublicCount < prevPublicCount * 0.5) {
      confirmReasons.push('public notes dropped from ' + prevPublicCount + ' to ' + newPublicCount);
    }
    if (disappeared.length > 0) {
      confirmReasons.push('non-empty sections removed or emptied: ' + disappeared.join(', '));
    }

    var confirmParts = [];
    if (isFirstShortcutSync || addedSections.length > 0) {
      var visibilityLabel = isRepoPrivate ? 'Private' : 'Public';
      var secSummaries = [];
      for (var ssi = 0; ssi < addedSections.length; ssi += 1) {
        var aSec = addedSections[ssi];
        var sampleTitles = [];
        var maxSamples = Math.min(2, aSec.notes.length);
        for (var sti = 0; sti < maxSamples; sti += 1) {
          sampleTitles.push('"' + aSec.notes[sti].name + '"');
        }
        var countLabel = aSec.notes.length === 1 ? '1 note' : (aSec.notes.length + ' notes');
        var extraCount = aSec.notes.length > 2 ? ', ...' : '';
        secSummaries.push(aSec.name + ' (' + countLabel + (sampleTitles.length ? ': ' + sampleTitles.join(', ') + extraCount : '') + ')');
      }
      var previewHeading = isFirstShortcutSync
        ? 'First sync to ' + visibilityLabel + ' repository'
        : 'New section(s) for ' + visibilityLabel + ' repository';
      confirmParts.push(previewHeading + ': ' + secSummaries.join('; ') + '. Confirm no identically named private Apple Notes folder was matched.');
    }
    if (confirmReasons.length > 0) {
      confirmParts.push('Detected major content drop: ' + confirmReasons.join('; ') + '.');
    }
    var confirmDrop = confirmParts.length > 0;
    var confirmDropMsg = confirmDrop
      ? confirmParts.join(' ') + ' This updates the remote GitHub snapshot only and never deletes notes in Apple Notes. Continue syncing?'
      : '';

    var existingMedia = {};
    var rmKeys = Object.keys(remoteMedia);
    for (var mki = 0; mki < rmKeys.length; mki += 1) {
      var mFile = rmKeys[mki];
      existingMedia['img_' + mFile.replace(/\./g, '_')] = remoteMedia[mFile];
    }
    var raKeys = Object.keys(remoteAttachments);
    for (var aki = 0; aki < raKeys.length; aki += 1) {
      var aFile = raKeys[aki];
      existingMedia['att_' + aFile.replace(/\./g, '_')] = remoteAttachments[aFile];
    }

    var state = {
      repoPrivate: isRepoPrivate ? '1' : '0',
      rootFolderName: rootFolderName,
      rootFolderId: prevSnapshot && prevSnapshot.root && prevSnapshot.root.id ? prevSnapshot.root.id : '',
      publicNotesSha: publicNotesSha,
      noteRoutesSha: noteRoutesSha,
      prevRoutes: prevRoutes,
      remoteMedia: remoteMedia,
      remoteAttachments: remoteAttachments,
      rootPlan: rootPlan,
      plannedSections: plannedSections
    };

    return {
      ok: true,
      okFlag: '1',
      confirmDropFlag: confirmDrop ? '1' : '0',
      confirmDropMsg: confirmDropMsg,
      todoNotes: todoNotes,
      existingMedia: existingMedia,
      stateB64: utf8ToBase64(JSON.stringify(state))
    };
  }

  function replaceImagePlaceholders(text, imgToken, imgs, label, isMarkdown) {
    var src = String(text || '');
    var tokenRe = new RegExp('\\{\\{' + imgToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '_(\\d+)\\}\\}', 'g');
    var replaced = src.replace(tokenRe, function (_full, numStr) {
      var idx = Number(numStr) - 1;
      if (!Number.isInteger(idx) || idx < 0 || idx >= imgs.length) {
        throw new Error('Missing uploaded image for placeholder ' + _full + ' in ' + label);
      }
      return imgs[idx];
    });
    if (new RegExp('\\{\\{' + imgToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '_\\d+\\}\\}').test(replaced)) {
      throw new Error('Unresolved image placeholder remained in ' + label);
    }
    var hasResidual = isMarkdown ? hasMarkdownDataImage(replaced) : hasHtmlDataImage(replaced);
    if (hasResidual) {
      throw new Error('Residual data:image/ Base64 found in ' + label);
    }
    return replaced;
  }

  function buildCommit(input) {
    var baseTreeSha = String(input.baseTreeSha || '').trim();
    var headCommitSha = String(input.headCommitSha || '').trim();
    if (!/^[0-9a-f]{40}$/i.test(baseTreeSha) || !/^[0-9a-f]{40}$/i.test(headCommitSha)) {
      throw new Error('Invalid baseTreeSha or headCommitSha');
    }
    var botName = base64ToUtf8(input.botNameB64).trim();
    var botEmail = base64ToUtf8(input.botEmailB64).trim();
    if (!botName || !botEmail) {
      throw new Error('Missing botName or botEmail');
    }

    var state = JSON.parse(base64ToUtf8(input.stateB64));
    var isRepoPrivate = String(state.repoPrivate || '0') === '1';
    var prevSnapshot = decodeBlobJson(state.publicNotesSha, input.publicNotesRespB64, 'notes-export/public-notes.json');
    var prevRoutes = state.prevRoutes || { version: 1, notes: {} };
    var remoteMedia = state.remoteMedia || {};
    var remoteAttachments = state.remoteAttachments || {};
    if (input.treeIndexB64) {
      var freshTreeIndex = JSON.parse(base64ToUtf8(input.treeIndexB64));
      if (freshTreeIndex && freshTreeIndex.remoteMedia) remoteMedia = freshTreeIndex.remoteMedia;
      if (freshTreeIndex && freshTreeIndex.remoteAttachments) remoteAttachments = freshTreeIndex.remoteAttachments;
    }

    var prevRootNote = prevSnapshot && prevSnapshot.root && Array.isArray(prevSnapshot.root.notes)
      ? prevSnapshot.root.notes[0] || null
      : null;
    var prevSectionNotesByKey = Object.create(null);
    if (prevSnapshot && Array.isArray(prevSnapshot.sections)) {
      for (var psi = 0; psi < prevSnapshot.sections.length; psi += 1) {
        var ps = prevSnapshot.sections[psi];
        if (!ps || !ps.name) continue;
        prevSectionNotesByKey[normalizeFolderKey(ps.name)] = Array.isArray(ps.notes) ? ps.notes : [];
      }
    }

    var uploadedMediaMap = Object.create(null);
    var uploadedAttMap = Object.create(null);
    var upLines = decodeLines(input.uploadedMediaB64);
    for (var ui = 0; ui < upLines.length; ui += 1) {
      var upParts = upLines[ui].split('|');
      if (upParts.length !== 3) {
        throw new Error('Invalid uploaded media row: ' + upLines[ui]);
      }
      var kind = upParts[0];
      var fileName = upParts[1];
      var sha = upParts[2];
      if (!/^[0-9a-f]{40}$/i.test(sha)) {
        throw new Error('Invalid Git blob SHA for uploaded ' + kind + ' ' + fileName);
      }
      if (kind === 'img') {
        assertSafeFileName(fileName, MANAGED_IMG_RE, 'image');
        uploadedMediaMap[fileName] = sha;
      } else if (kind === 'att') {
        assertSafeFileName(fileName, MANAGED_ATT_RE, 'attachment');
        uploadedAttMap[fileName] = sha;
      } else {
        throw new Error('Unknown uploaded media kind: ' + kind);
      }
    }

    var processedBySlot = Object.create(null);
    var procLines = decodeLines(input.processedB64);
    for (var pi = 0; pi < procLines.length; pi += 1) {
      var parts = procLines[pi].split('|');
      if (parts.length !== 12) {
        throw new Error('Invalid processed note row field count: ' + parts.length);
      }
      var slotKey = parts[2];
      var imgs = parts[9] ? parts[9].split(',').filter(Boolean) : [];
      for (var ii = 0; ii < imgs.length; ii += 1) {
        assertSafeFileName(imgs[ii], MANAGED_IMG_RE, 'image');
      }
      var imgToken = parts[10] || 'MOIRE_IMG';
      if (!/^[A-Za-z0-9_]+$/.test(imgToken)) {
        throw new Error('Invalid imgToken: ' + imgToken);
      }
      var cleanHtml = replaceImagePlaceholders(base64ToUtf8(parts[7]), imgToken, imgs, slotKey + ' HTML', false);
      var markdown = replaceImagePlaceholders(base64ToUtf8(parts[8]), imgToken, imgs, slotKey + ' Markdown', true);
      var attLines = decodeLines(parts[11]);
      var attachments = [];
      for (var ai = 0; ai < attLines.length; ai += 1) {
        var ap = attLines[ai].split('|');
        if (ap.length !== 5) {
          throw new Error('Invalid attachment row field count: ' + ap.length);
        }
        var attFile = ap[0];
        assertSafeFileName(attFile, MANAGED_ATT_RE, 'attachment');
        var rawTitle = base64ToUtf8(ap[1]).trim() || attFile;
        var normExt = ap[2].toLowerCase().replace(/^\./, '') || 'bin';
        var sizeNum = Number(ap[3]);
        if (!Number.isFinite(sizeNum) || sizeNum < 0) {
          throw new Error('Invalid attachment size for ' + attFile + ': ' + ap[3]);
        }
        var attSha = ap[4];
        if (attSha && /^[0-9a-f]{40}$/i.test(attSha)) {
          uploadedAttMap[attFile] = attSha;
        }
        var attKind = attachmentKindFromExt(normExt);
        attachments.push({
          mediaPath: 'media/attachments/' + attFile,
          kind: attKind,
          extension: normExt,
          mime: mimeForAttachment(attKind, normExt),
          title: rawTitle,
          filename: sanitizeFilename(rawTitle, normExt),
          size: Math.round(sizeNum)
        });
      }

      processedBySlot[slotKey] = {
        body: cleanHtml,
        markdown: markdown,
        attachments: attachments
      };
    }

    function materializeNote(planItem) {
      if (planItem.isReused && planItem.prevRef) {
        var prev = planItem.prevRef.type === 'root'
          ? prevRootNote
          : (prevSectionNotesByKey[planItem.prevRef.sectionKey] || [])[planItem.prevRef.noteIdx];
        if (!prev) {
          throw new Error('Missing previous note for reused slot ' + planItem.slotKey);
        }
        var reusedCopy = JSON.parse(JSON.stringify(prev));
        reusedCopy.name = planItem.name;
        if (!prev.created || !sameTimestampSecond(prev.created, planItem.createdIso)) {
          reusedCopy.created = planItem.createdIso;
        }
        if (!prev.modified || !sameTimestampSecond(prev.modified, planItem.modifiedIso)) {
          reusedCopy.modified = planItem.modifiedIso;
        }
        if (planItem.pinned) {
          reusedCopy.pinned = true;
        } else {
          delete reusedCopy.pinned;
        }
        reusedCopy.tags = planItem.tags;
        return reusedCopy;
      }

      var proc = processedBySlot[planItem.slotKey];
      if (!proc) {
        throw new Error('Missing processed payload for dirty note slot ' + planItem.slotKey);
      }
      var uuid = planItem.matchedUuid || deterministicUuid(planItem.createdIso + '|' + planItem.sectionKey + '|' + planItem.name);
      var id = planItem.matchedId || ('shortcuts:' + uuid);
      var noteObj = {
        name: planItem.name,
        id: id,
        uuid: uuid,
        created: planItem.createdIso,
        modified: planItem.modifiedIso
      };
      if (planItem.pinned) {
        noteObj.pinned = true;
      }
      noteObj.tags = planItem.tags;
      noteObj.body = proc.body;
      noteObj.markdown = proc.markdown;
      if (proc.attachments.length > 0) {
        noteObj.attachments = proc.attachments;
      }
      return noteObj;
    }

    var rootNoteObj = materializeNote(state.rootPlan);
    var rootObj = { name: state.rootFolderName };
    if (state.rootFolderId) rootObj.id = state.rootFolderId;
    rootObj.notes = [rootNoteObj];

    var sectionsOut = [];
    for (var s = 0; s < state.plannedSections.length; s += 1) {
      var pSec = state.plannedSections[s];
      var sObj = { name: pSec.name };
      if (pSec.id) sObj.id = pSec.id;
      sObj.notes = [];
      for (var n = 0; n < pSec.notes.length; n += 1) {
        sObj.notes.push(materializeNote(pSec.notes[n]));
      }
      sectionsOut.push(sObj);
    }

    var nextSnapshot = {
      exporter: 'shortcuts-cherri',
      includeDrafts: false,
      root: rootObj,
      sections: sectionsOut
    };

    // Update note-routes.json preserving historical entries & recording rename/move aliases
    var nextRouteNotes = {};
    var oldNotes = prevRoutes && prevRoutes.notes && typeof prevRoutes.notes === 'object' ? prevRoutes.notes : {};
    var oldKeys = Object.keys(oldNotes);
    for (var ok = 0; ok < oldKeys.length; ok += 1) {
      var oldRec = oldNotes[oldKeys[ok]] || {};
      nextRouteNotes[oldKeys[ok]] = {
        route: String(oldRec.route || ''),
        aliases: Array.isArray(oldRec.aliases) ? oldRec.aliases.slice() : []
      };
    }

    var seenRoutesInBuild = Object.create(null);
    for (var rs = 0; rs < sectionsOut.length; rs += 1) {
      var sec = sectionsOut[rs];
      var secSlug = assertSafeSectionKey(normalizeFolderKey(sec.name), sec.name);
      for (var rn = 0; rn < sec.notes.length; rn += 1) {
        var note = sec.notes[rn];
        var isSecIndex = isIndexName(note.name);
        var routeForCheck = isSecIndex
          ? ('/' + secSlug + '/')
          : ('/' + secSlug + '/' + (extractCustomSlugFromBody(note.body, note.markdown) || slugify(note.name)) + '/');
        var routeCmpKey = routeForCheck.normalize('NFC').toLocaleLowerCase();
        if (seenRoutesInBuild[routeCmpKey] !== undefined) {
          throw new Error('Duplicate note URL ' + routeForCheck + ' in section "' + sec.name + '" between "' + seenRoutesInBuild[routeCmpKey] + '" and "' + note.name + '". Rename one note or set a custom slug in a name | value table.');
        }
        seenRoutesInBuild[routeCmpKey] = note.name;
        if (isSecIndex) continue;
        var rKey = routeKeyForNote(note);
        var curRoute = routeForCheck;
        var prevRec = nextRouteNotes[rKey];
        var aliasSet = Object.create(null);
        var aliases = prevRec && Array.isArray(prevRec.aliases) ? prevRec.aliases : [];
        for (var ali = 0; ali < aliases.length; ali += 1) {
          var a = String(aliases[ali] || '').trim();
          if (a && a !== curRoute) aliasSet[a] = true;
        }
        if (prevRec && prevRec.route && prevRec.route !== curRoute) {
          aliasSet[prevRec.route] = true;
        }
        nextRouteNotes[rKey] = {
          route: curRoute,
          aliases: Object.keys(aliasSet).sort()
        };
      }
    }

    var nextRoutes = { version: 1, notes: sortObjectKeys(nextRouteNotes) };

    // Collect referenced media & attachments across ALL notes in nextSnapshot and prevSnapshot
    var refMedia = Object.create(null);
    var refAtts = Object.create(null);
    var allOutNotes = [rootNoteObj];
    for (var as = 0; as < sectionsOut.length; as += 1) {
      for (var an = 0; an < sectionsOut[as].notes.length; an += 1) {
        allOutNotes.push(sectionsOut[as].notes[an]);
      }
    }
    for (var aon = 0; aon < allOutNotes.length; aon += 1) {
      var outNote = allOutNotes[aon];
      if (!isRepoPrivate) {
        var outLock = inspectNoteLockState(outNote.body, outNote.markdown, outNote.name);
        if (outLock.hasLock) {
          throw new Error('Repository is Public, but note "' + outNote.name + '" uses password/lock settings. Make your GitHub repository Private before syncing locked notes.');
        }
      }
      collectHtmlMediaRefs(outNote.body, refMedia);
      if (typeof outNote.markdown === 'string') {
        collectMarkdownMediaRefs(outNote.markdown, refMedia);
      }
      collectAttachmentRefs(outNote, refAtts);
    }

    var prevRefMedia = Object.create(null);
    var prevRefAtts = Object.create(null);
    if (prevSnapshot) {
      var allPrevNotes = [];
      if (prevSnapshot.root && Array.isArray(prevSnapshot.root.notes)) {
        for (var prn = 0; prn < prevSnapshot.root.notes.length; prn += 1) {
          allPrevNotes.push(prevSnapshot.root.notes[prn]);
        }
      }
      if (Array.isArray(prevSnapshot.sections)) {
        for (var pss = 0; pss < prevSnapshot.sections.length; pss += 1) {
          var pNotesArr = prevSnapshot.sections[pss] && Array.isArray(prevSnapshot.sections[pss].notes)
            ? prevSnapshot.sections[pss].notes
            : [];
          for (var pnn = 0; pnn < pNotesArr.length; pnn += 1) {
            allPrevNotes.push(pNotesArr[pnn]);
          }
        }
      }
      for (var apn = 0; apn < allPrevNotes.length; apn += 1) {
        var pnObj = allPrevNotes[apn];
        if (!pnObj) continue;
        collectHtmlMediaRefs(pnObj.body, prevRefMedia);
        if (typeof pnObj.markdown === 'string') {
          collectMarkdownMediaRefs(pnObj.markdown, prevRefMedia);
        }
        collectAttachmentRefs(pnObj, prevRefAtts);
      }
    }

    var treeEntries = [];
    var addedMedia = 0;
    var deletedMedia = 0;
    var addedAtts = 0;
    var deletedAtts = 0;

    var refMediaNames = Object.keys(refMedia).sort();
    for (var rmi = 0; rmi < refMediaNames.length; rmi += 1) {
      var mf = refMediaNames[rmi];
      if (remoteMedia[mf]) continue;
      if (!uploadedMediaMap[mf]) {
        throw new Error('Missing uploaded blob SHA for referenced media: ' + mf);
      }
      treeEntries.push({
        path: 'notes-export/media/' + mf,
        mode: '100644',
        type: 'blob',
        sha: uploadedMediaMap[mf]
      });
      addedMedia += 1;
    }

    var refAttNames = Object.keys(refAtts).sort();
    for (var rai = 0; rai < refAttNames.length; rai += 1) {
      var af = refAttNames[rai];
      if (remoteAttachments[af]) continue;
      if (!uploadedAttMap[af]) {
        throw new Error('Missing uploaded blob SHA for referenced attachment: ' + af);
      }
      treeEntries.push({
        path: 'notes-export/media/attachments/' + af,
        mode: '100644',
        type: 'blob',
        sha: uploadedAttMap[af]
      });
      addedAtts += 1;
    }

    if (prevSnapshot) {
      var remoteMediaNames = Object.keys(remoteMedia).sort();
      for (var dmi = 0; dmi < remoteMediaNames.length; dmi += 1) {
        var dm = remoteMediaNames[dmi];
        if (prevRefMedia[dm] && !refMedia[dm]) {
          treeEntries.push({
            path: 'notes-export/media/' + dm,
            mode: '100644',
            type: 'blob',
            sha: null
          });
          deletedMedia += 1;
        }
      }

      var remoteAttNames = Object.keys(remoteAttachments).sort();
      for (var dai = 0; dai < remoteAttNames.length; dai += 1) {
        var da = remoteAttNames[dai];
        if (prevRefAtts[da] && !refAtts[da]) {
          treeEntries.push({
            path: 'notes-export/media/attachments/' + da,
            mode: '100644',
            type: 'blob',
            sha: null
          });
          deletedAtts += 1;
        }
      }
    }

    var dirtyCount = Object.keys(processedBySlot).length;
    var snapshotChanged =
      !state.publicNotesSha ||
      dirtyCount > 0 ||
      canonicalSnapshotJson(prevSnapshot) !== canonicalSnapshotJson(nextSnapshot);
    var routesChanged =
      !state.noteRoutesSha ||
      canonicalRoutesJson(prevRoutes) !== canonicalRoutesJson(nextRoutes);

    var publicNotesJsonB64 = '';
    if (snapshotChanged) {
      publicNotesJsonB64 = utf8ToBase64(JSON.stringify(nextSnapshot));
      treeEntries.push({
        path: 'notes-export/public-notes.json',
        mode: '100644',
        type: 'blob',
        sha: '__MOIRE_PUBLIC_NOTES_BLOB_SHA__'
      });
    }
    if (routesChanged) {
      treeEntries.push({
        path: 'notes-export/note-routes.json',
        mode: '100644',
        type: 'blob',
        content: JSON.stringify(nextRoutes, null, 2) + '\n'
      });
    }

    for (var ti = 0; ti < treeEntries.length; ti += 1) {
      if (treeEntries[ti].path.indexOf('notes-export/') !== 0) {
        throw new Error('Refusing to emit Git tree entry outside notes-export/: ' + treeEntries[ti].path);
      }
    }

    if (treeEntries.length === 0) {
      return {
        ok: true,
        okFlag: '1',
        noop: true,
        noopFlag: '1',
        summary: 'Already up to date'
      };
    }

    var partsSummary = [];
    if (dirtyCount > 0) partsSummary.push('updated ' + dirtyCount + ' note(s)');
    else if (snapshotChanged) partsSummary.push('synced index changes');
    if (routesChanged) partsSummary.push('updated routes');
    if (addedMedia || deletedMedia) {
      var mp = [];
      if (addedMedia) mp.push('+' + addedMedia);
      if (deletedMedia) mp.push('-' + deletedMedia);
      partsSummary.push('media ' + mp.join(' '));
    }
    if (addedAtts || deletedAtts) {
      var ap2 = [];
      if (addedAtts) ap2.push('+' + addedAtts);
      if (deletedAtts) ap2.push('-' + deletedAtts);
      partsSummary.push('attachments ' + ap2.join(' '));
    }
    var summary = partsSummary.join(', ') || 'updated notes-export';
    var commitMessage = 'sync(notes): ' + summary;

    var commitTemplateJson = JSON.stringify({
      message: commitMessage,
      tree: '__MOIRE_NEW_TREE_SHA__',
      parents: [headCommitSha],
      author: { name: botName, email: botEmail },
      committer: { name: botName, email: botEmail }
    });

    return {
      ok: true,
      okFlag: '1',
      noop: false,
      noopFlag: '0',
      summary: summary,
      commitMessage: commitMessage,
      publicNotesJsonB64: publicNotesJsonB64,
      commitTemplateJson: commitTemplateJson,
      treePayloadJson: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeEntries
      })
    };
  }

  try {
    var input = JSON.parse(base64ToUtf8(window.IN));
    if (!input || typeof input.mode !== 'string') {
      throw new Error('Missing mode in input JSON');
    }
    if (input.mode === 'index_tree') {
      writeOutput(indexTree(input));
    } else if (input.mode === 'local_fingerprint') {
      writeOutput(localFingerprint(input));
    } else if (input.mode === 'plan_sections') {
      writeOutput(planSections(input));
    } else if (input.mode === 'build_commit') {
      writeOutput(buildCommit(input));
    } else {
      throw new Error('Unsupported mode: ' + input.mode);
    }
  } catch (err) {
    writeOutput({
      ok: false,
      okFlag: '0',
      error: String((err && err.message) || err)
    });
  }
})();
