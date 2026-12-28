export const URL_BINDING_PRIMORDIALS = [
  "ArrayPrototypeIndexOf",
  "NumberPrototypeToString",
  "ObjectDefineProperty",
  "ReflectConstruct",
  "RegExpPrototypeExec",
  "StringFromCharCode",
  "StringPrototypeCharCodeAt",
  "StringPrototypeEndsWith",
  "StringPrototypeIndexOf",
  "StringPrototypeLastIndexOf",
  "StringPrototypeSlice",
  "StringPrototypeSplit",
  "StringPrototypeStartsWith",
  "StringPrototypeToLowerCase",
  "StringPrototypeToWellFormed",
  "encodeURIComponent",
];

// Node's internalBinding('url') at v26.15.1: src/node_url.cc over the ada::url class of ada 4.1.1.
export const URL_BINDING = String.raw`const OMITTED = 4294967295;
const NOT_SPECIAL = 1;
const FILE = 6;
const SPECIAL_SCHEMES = ["http", undefined, "https", "ws", "ftp", "wss", "file"];
const SPECIAL_PORTS = [80, 0, 443, 80, 21, 443, 0];
const HEX = "0123456789ABCDEF";
const C0_CONTROL_SET = /[\0-\x1f\x7f]/;
const SPECIAL_QUERY_SET = /[\0-\x20"#'<>\x7f]/;
const QUERY_SET = /[\0-\x20"#<>\x7f]/;
const FRAGMENT_SET = /[\0-\x20"<>\x60\x7f]/;
const USERINFO_SET = /[\0-\x20"#/:;<=>?@[\\\]^\x60{|}\x7f]/;
const PATH_SET = /[\0-\x20"#<>?^\x60{}\x7f]/;
const FORBIDDEN_HOST = /[\0\t\n\r #/:<>?@[\\\]^|]/;
const FORBIDDEN_DOMAIN = /[\0-\x20#%/:<>?@[\\\]^|\x7f]/;
const TAB_OR_NEWLINE = /[\t\n\r]/;
const PATH_CHARACTER = /[\0\t\n\r "#%?[\\\]^|~]/;
const WINDOWS_DRIVE_LETTER = /^[A-Za-z][:|](?:$|[/\\?#])/;
const NORMALIZED_WINDOWS_DRIVE_LETTER = /^[A-Za-z]:$/;
const DOUBLE_DOT_SEGMENT = /^(?:\.|%2e){2}$/i;
const XN_LABEL = /(?:^|\.)xn--/;
const SINGLE_DOT_SEGMENT = /^(?:\.|%2e)$/i;
const isMatch = (pattern, text) => RegExpPrototypeExec(pattern, text) !== null;
const isSpecial = (url) => url.type !== NOT_SPECIAL;
const hasCredentials = (url) => url.username !== "" || url.password !== "";
const cannotHaveCredentialsOrPort = (url) => url.host === undefined || url.host === "" || url.type === FILE;
const getSchemeType = (scheme) => {
  const type = ArrayPrototypeIndexOf(SPECIAL_SCHEMES, scheme);
  return type === -1 ? NOT_SPECIAL : type;
};
const findDelimiter = (pattern, text) => RegExpPrototypeExec(pattern, text)?.index ?? text.length;

// Every byte above 0x7f is percent-encoded in each part but a special URL's host, which decodes it again.
const encodeUtf8 = (text) => {
  if (!isMatch(/[^\0-\x7f]/, text)) return text;
  let encoded = "";
  let start = 0;
  while (start < text.length) {
    const run = RegExpPrototypeExec(/^(?:[\0-\x7f]+|[^\0-\x7f]+)/, StringPrototypeSlice(text, start))[0];
    encoded += StringPrototypeCharCodeAt(run, 0) < 0x80 ? run : encodeURIComponent(StringPrototypeToWellFormed(run));
    start += run.length;
  }
  return encoded;
};
const percentEncode = (input, set) => {
  if (!isMatch(set, input)) return input;
  let encoded = "";
  for (let index = 0; index < input.length; index++) {
    const code = StringPrototypeCharCodeAt(input, index);
    encoded += isMatch(set, input[index]) ? "%" + HEX[code >> 4] + HEX[code & 15] : input[index];
  }
  return encoded;
};
const removeTabOrNewline = (input) => {
  if (!isMatch(TAB_OR_NEWLINE, input)) return input;
  let kept = "";
  for (let index = 0; index < input.length; index++) {
    if (!isMatch(TAB_OR_NEWLINE, input[index])) kept += input[index];
  }
  return kept;
};

const parseIpv4Number = (text) => {
  const isHex = isMatch(/^0x/i, text);
  const isOctal = !isHex && isMatch(/^0[0-9]/, text);
  const digits = isHex ? StringPrototypeSlice(text, 2) : text;
  if (!isMatch(isHex ? /^[0-9a-f]*$/i : isOctal ? /^[0-7]+$/ : /^[0-9]+$/, digits)) return undefined;
  const radix = isHex ? 16 : isOctal ? 8 : 10;
  let value = 0;
  for (let index = 0; index < digits.length; index++) {
    const code = StringPrototypeCharCodeAt(digits, index);
    value = value * radix + (code < 58 ? code - 48 : (code | 32) - 87);
    if (value > 0xffffffff) return undefined;
  }
  return value;
};
const removeLastDot = (host) => (StringPrototypeEndsWith(host, ".") ? StringPrototypeSlice(host, 0, -1) : host);
const isIpv4 = (host) => {
  const name = removeLastDot(host);
  return isMatch(/^(?:[0-9]+|0x[0-9a-f]*)$/, StringPrototypeSlice(name, StringPrototypeLastIndexOf(name, ".") + 1));
};
const parseIpv4 = (host) => {
  const parts = StringPrototypeSplit(removeLastDot(host), ".");
  if (parts.length > 4) return undefined;
  let address = 0;
  for (let index = 0; index < parts.length; index++) {
    const segment = parseIpv4Number(parts[index]);
    const isLast = index === parts.length - 1;
    if (segment === undefined || segment >= (isLast ? 2 ** (32 - index * 8) : 256)) return undefined;
    address = isLast ? address * 2 ** (32 - index * 8) + segment : address * 256 + segment;
  }
  return (address >>> 24) + "." + ((address >>> 16) & 255) + "." + ((address >>> 8) & 255) + "." + (address & 255);
};
const serializeIpv6 = (address) => {
  let compress = 0;
  let compressLength = 0;
  for (let index = 0; index < 8; ) {
    let next = index;
    while (next < 8 && address[next] === 0) next++;
    if (next - index > compressLength) {
      compressLength = next - index;
      compress = index;
    }
    index = next + 1;
  }
  let output = "[";
  for (let index = 0; index < 8; index++) {
    if (compressLength > 1 && index === compress) {
      output += index === 0 ? "::" : ":";
      index += compressLength - 1;
      continue;
    }
    output += NumberPrototypeToString(address[index], 16);
    if (index < 7) output += ":";
  }
  return output + "]";
};
const parseIpv6 = (input) => {
  if (input.length === 0 || input.length > 45) return undefined;
  const address = [0, 0, 0, 0, 0, 0, 0, 0];
  let pointer = 0;
  let pieceIndex = 0;
  let compress = -1;
  if (input[0] === ":") {
    if (input[1] !== ":") return undefined;
    pointer = 2;
    compress = ++pieceIndex;
  }
  while (pointer < input.length) {
    if (pieceIndex === 8) return undefined;
    if (input[pointer] === ":") {
      if (compress !== -1) return undefined;
      pointer++;
      compress = ++pieceIndex;
      continue;
    }
    const digits = RegExpPrototypeExec(/^[0-9a-f]{0,4}/i, StringPrototypeSlice(input, pointer))[0];
    if (input[pointer + digits.length] === ".") {
      if (digits.length === 0 || pieceIndex > 6) return undefined;
      const parts = RegExpPrototypeExec(/^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$/, StringPrototypeSlice(input, pointer));
      if (parts === null || +parts[1] > 255 || +parts[2] > 255 || +parts[3] > 255 || +parts[4] > 255) return undefined;
      address[pieceIndex++] = parts[1] * 256 + +parts[2];
      address[pieceIndex++] = parts[3] * 256 + +parts[4];
      break;
    }
    if (digits.length === 0) return undefined;
    pointer += digits.length;
    if (input[pointer] === ":") {
      pointer++;
      if (pointer === input.length) return undefined;
    } else if (pointer !== input.length) {
      return undefined;
    }
    address[pieceIndex++] = +("0x" + digits);
  }
  if (compress === -1) return pieceIndex === 8 ? serializeIpv6(address) : undefined;
  const right = pieceIndex - compress;
  if (8 - right !== compress) {
    for (let index = right - 1; index >= 0; index--) {
      address[8 - right + index] = address[compress + index];
      address[compress + index] = 0;
    }
  }
  return serializeIpv6(address);
};

const percentDecode = (input) => {
  let decoded = "";
  for (let index = 0; index < input.length; index++) {
    const escape = input[index] === "%" ? RegExpPrototypeExec(/^%[0-9a-f]{2}/i, StringPrototypeSlice(input, index, index + 3)) : null;
    decoded += escape === null ? input[index] : StringFromCharCode(+("0x" + StringPrototypeSlice(escape[0], 1)));
    if (escape !== null) index += 2;
  }
  return decoded;
};
const parseHost = (url, input) => {
  if (input[0] === "[") {
    return StringPrototypeEndsWith(input, "]") ? parseIpv6(StringPrototypeSlice(input, 1, -1)) : undefined;
  }
  if (!isSpecial(url)) return isMatch(FORBIDDEN_HOST, input) ? undefined : percentEncode(input, C0_CONTROL_SET);
  const domain = percentDecode(input);
  if (isMatch(/[^\0-\x7f]/, domain)) unmodeled("URL with a non-ASCII host");
  const host = StringPrototypeToLowerCase(domain);
  if (host === "" || isMatch(FORBIDDEN_DOMAIN, host)) return undefined;
  return isIpv4(host) ? parseIpv4(host) : host;
};

// The number of characters read, or -1 for a port that fails the URL.
const parsePort = (url, view, isTrailingChecked) => {
  if (view[0] === "-") return -1;
  const digits = RegExpPrototypeExec(/^[0-9]*/, view)[0];
  let port = 0;
  for (let index = 0; index < digits.length; index++) {
    port = port * 10 + StringPrototypeCharCodeAt(digits, index) - 48;
    if (port > 65535) return -1;
  }
  const next = view[digits.length];
  if (isTrailingChecked && next !== undefined && next !== "/" && next !== "?" && !(isSpecial(url) && next === "\\")) return -1;
  const defaultPort = SPECIAL_PORTS[url.type];
  url.port = digits !== "" && (defaultPort === 0 || defaultPort !== port) ? port : undefined;
  return digits.length;
};

const shortenPath = (path, type) => {
  if (type === FILE && StringPrototypeIndexOf(path, "/", 1) === -1 && isMatch(NORMALIZED_WINDOWS_DRIVE_LETTER, StringPrototypeSlice(path, 1))) return path;
  const last = StringPrototypeLastIndexOf(path, "/");
  return last === -1 ? path : StringPrototypeSlice(path, 0, last);
};
const parsePreparedPath = (url, input) => {
  const separator = isSpecial(url) ? /[/\\]/ : /\//;
  let rest = input;
  while (true) {
    const location = findDelimiter(separator, rest);
    const isLast = location === rest.length;
    const segment = StringPrototypeSlice(rest, 0, location);
    if (isMatch(DOUBLE_DOT_SEGMENT, segment)) {
      url.path = shortenPath(url.path, url.type);
      if (isLast) url.path += "/";
    } else if (isMatch(SINGLE_DOT_SEGMENT, segment)) {
      if (isLast) url.path += "/";
    } else if (url.type === FILE && url.path === "" && segment.length === 2 && isMatch(WINDOWS_DRIVE_LETTER, segment)) {
      url.path = "/" + segment[0] + ":";
    } else {
      url.path += "/" + percentEncode(segment, PATH_SET);
    }
    if (isLast) return;
    rest = StringPrototypeSlice(rest, location + 1);
  }
};
const parsePath = (url, input) => {
  const path = removeTabOrNewline(input);
  if (path === "") {
    if (isSpecial(url) || url.host === undefined) url.path = "/";
    return;
  }
  const isRooted = path[0] === "/" || (isSpecial(url) && path[0] === "\\");
  parsePreparedPath(url, isRooted ? StringPrototypeSlice(path, 1) : path);
};

const setScheme = (url, scheme) => {
  url.scheme = scheme;
  url.type = getSchemeType(scheme);
};
const copyAuthority = (url, base) => {
  url.username = base.username;
  url.password = base.password;
  url.host = base.host;
  url.port = base.port;
};

const findHostEnd = (url, view) => {
  const delimiter = isSpecial(url) ? /[:/\\?[]/ : /[:/?[]/;
  let location = 0;
  while (true) {
    location += findDelimiter(delimiter, StringPrototypeSlice(view, location));
    if (view[location] !== "[") return location;
    location = StringPrototypeIndexOf(view, "]", location);
    if (location === -1) return view.length;
  }
};

const parseUrl = (userInput, base) => {
  const url = { type: NOT_SPECIAL, scheme: "", username: "", password: "", host: undefined, port: undefined, hasOpaquePath: false, path: "", query: undefined, hash: undefined };
  const trimmed = RegExpPrototypeExec(/^[\0-\x20]*([^]*?)[\0-\x20]*$/, removeTabOrNewline(encodeUtf8(userInput)))[1];
  const hashStart = StringPrototypeIndexOf(trimmed, "#");
  const input = hashStart === -1 ? trimmed : StringPrototypeSlice(trimmed, 0, hashStart);
  if (hashStart !== -1) url.hash = percentEncode(StringPrototypeSlice(trimmed, hashStart + 1), FRAGMENT_SET);
  const size = input.length;
  let position = 0;
  let state = "NO_SCHEME";
  const scheme = RegExpPrototypeExec(/^[a-z][a-z0-9+.-]*(?=:)/i, input);
  if (scheme !== null) {
    setScheme(url, StringPrototypeToLowerCase(scheme[0]));
    position = scheme[0].length + 1;
    if (url.type === FILE) {
      state = "FILE";
    } else if (isSpecial(url) && base?.type === url.type) {
      state = "SPECIAL_RELATIVE_OR_AUTHORITY";
    } else if (isSpecial(url)) {
      state = "SPECIAL_AUTHORITY_SLASHES";
    } else if (input[position] === "/") {
      state = "PATH_OR_AUTHORITY";
      position++;
    } else {
      state = "OPAQUE_PATH";
    }
  }
  while (position <= size) {
    switch (state) {
      case "NO_SCHEME": {
        const isOnlyHash = hashStart !== -1 && position === size;
        if (base === undefined || (base.hasOpaquePath && !isOnlyHash)) return undefined;
        if (base.hasOpaquePath) {
          url.scheme = base.scheme;
          url.hasOpaquePath = true;
          url.path = base.path;
          url.query = base.query;
          return url;
        }
        state = base.type === FILE ? "FILE" : "RELATIVE_SCHEME";
        break;
      }
      case "SPECIAL_RELATIVE_OR_AUTHORITY":
        if (StringPrototypeStartsWith(input, "//", position)) {
          state = "SPECIAL_AUTHORITY_SLASHES";
        } else {
          state = "RELATIVE_SCHEME";
        }
        break;
      case "PATH_OR_AUTHORITY":
        if (input[position] === "/") {
          state = "AUTHORITY";
          position++;
        } else {
          state = "PATH";
        }
        break;
      case "RELATIVE_SCHEME":
        setScheme(url, base.scheme);
        if (input[position] === "/" || (isSpecial(url) && input[position] === "\\")) {
          state = "RELATIVE_SLASH";
        } else {
          copyAuthority(url, base);
          url.path = base.path;
          url.query = base.query;
          if (input[position] === "?") {
            state = "QUERY";
          } else if (position !== size) {
            url.query = undefined;
            url.path = shortenPath(url.path, url.type);
            state = "PATH";
            break;
          }
        }
        position++;
        break;
      case "RELATIVE_SLASH":
        if (input[position] === "/" || (isSpecial(url) && input[position] === "\\")) {
          state = isSpecial(url) ? "SPECIAL_AUTHORITY_SLASHES" : "AUTHORITY";
          position++;
        } else {
          copyAuthority(url, base);
          state = "PATH";
        }
        break;
      case "SPECIAL_AUTHORITY_SLASHES":
        while (input[position] === "/" || input[position] === "\\") position++;
        state = "AUTHORITY";
        break;
      case "AUTHORITY": {
        const end = position + findDelimiter(isSpecial(url) ? /[/\\?]/ : /[/?]/, StringPrototypeSlice(input, position));
        const authority = StringPrototypeSlice(input, position, end);
        const at = StringPrototypeLastIndexOf(authority, "@");
        if (at !== -1) {
          if (at === authority.length - 1) return undefined;
          const colon = StringPrototypeIndexOf(authority, ":");
          const nameEnd = colon === -1 || colon > at ? at : colon;
          url.username = percentEncode(StringPrototypeSlice(authority, 0, nameEnd), USERINFO_SET);
          if (nameEnd < at) url.password = percentEncode(StringPrototypeSlice(authority, nameEnd + 1, at), USERINFO_SET);
          position += at + 1;
        }
        state = "HOST";
        break;
      }
      case "HOST": {
        const end = position + findHostEnd(url, StringPrototypeSlice(input, position));
        const view = StringPrototypeSlice(input, position, end);
        position = end;
        const hasPort = input[end] === ":";
        if (view === "" && (hasPort || isSpecial(url))) return undefined;
        url.host = view === "" ? "" : parseHost(url, view);
        if (url.host === undefined) return undefined;
        state = "PATH_START";
        if (hasPort) {
          const length = parsePort(url, StringPrototypeSlice(input, end + 1), true);
          if (length === -1) return undefined;
          position += length + 1;
        }
        break;
      }
      case "OPAQUE_PATH": {
        const end = position + findDelimiter(/\?/, StringPrototypeSlice(input, position));
        const view = StringPrototypeSlice(input, position, end);
        position = end + 1;
        state = "QUERY";
        url.hasOpaquePath = true;
        url.path = percentEncode(StringPrototypeEndsWith(view, " ") ? StringPrototypeSlice(view, 0, -1) + "%20" : view, C0_CONTROL_SET);
        break;
      }
      case "PATH_START":
        if (isSpecial(url)) {
          state = "PATH";
          if (position === size) {
            url.path = "/";
            return url;
          }
          if (input[position] !== "/" && input[position] !== "\\") break;
        } else if (input[position] === "?") {
          state = "QUERY";
        } else if (position !== size) {
          state = "PATH";
          if (input[position] !== "/") break;
        }
        position++;
        break;
      case "PATH": {
        const end = position + findDelimiter(/\?/, StringPrototypeSlice(input, position));
        const view = StringPrototypeSlice(input, position, end);
        position = end + 1;
        state = "QUERY";
        parsePreparedPath(url, view);
        break;
      }
      case "QUERY":
        url.query = percentEncode(StringPrototypeSlice(input, position), isSpecial(url) ? SPECIAL_QUERY_SET : QUERY_SET);
        return url;
      case "FILE":
        setScheme(url, "file");
        url.host = "";
        if (input[position] === "/" || input[position] === "\\") {
          state = "FILE_SLASH";
        } else if (base?.type === FILE) {
          url.host = base.host;
          url.path = base.path;
          url.query = base.query;
          if (input[position] === "?") {
            state = "QUERY";
          } else if (position !== size) {
            url.query = undefined;
            url.path = isMatch(WINDOWS_DRIVE_LETTER, StringPrototypeSlice(input, position)) ? "" : shortenPath(url.path, url.type);
            state = "PATH";
            break;
          }
        } else {
          state = "PATH";
          break;
        }
        position++;
        break;
      case "FILE_SLASH":
        if (input[position] === "/" || input[position] === "\\") {
          state = "FILE_HOST";
          position++;
          break;
        }
        if (base?.type === FILE) {
          url.host = base.host;
          const drive = RegExpPrototypeExec(/^\/[A-Za-z]:(?=\/|$)/, base.path);
          if (drive !== null && !isMatch(WINDOWS_DRIVE_LETTER, StringPrototypeSlice(input, position))) url.path = drive[0];
        }
        state = "PATH";
        break;
      case "FILE_HOST": {
        const end = position + findDelimiter(/[/\\?]/, StringPrototypeSlice(input, position));
        const view = StringPrototypeSlice(input, position, end);
        if (isMatch(WINDOWS_DRIVE_LETTER, view)) {
          state = "PATH";
          break;
        }
        const host = view === "" ? "" : parseHost(url, view);
        if (host === undefined) return undefined;
        url.host = host === "localhost" ? "" : host;
        position = end;
        state = "PATH_START";
        break;
      }
    }
  }
  return url;
};

const getHref = (url) => {
  let href = url.scheme + ":";
  if (url.host !== undefined) {
    href += "//";
    if (hasCredentials(url)) href += url.username + (url.password === "" ? "" : ":" + url.password) + "@";
    href += url.host;
    if (url.port !== undefined) href += ":" + url.port;
  } else if (!url.hasOpaquePath && StringPrototypeStartsWith(url.path, "//")) {
    href += "/.";
  }
  href += url.path;
  if (url.query !== undefined) href += "?" + url.query;
  if (url.hash !== undefined) href += "#" + url.hash;
  return href;
};
const getComponents = (url) => {
  const protocolEnd = url.scheme.length + 1;
  let usernameEnd = protocolEnd;
  let hostStart = protocolEnd;
  let hostEnd = protocolEnd;
  let pathnameStart = protocolEnd;
  if (url.host !== undefined) {
    hostStart += 2;
    usernameEnd = hostStart + url.username.length;
    hostStart = usernameEnd + (url.password === "" ? 0 : url.password.length + 1);
    hostEnd = hostStart + url.host.length + (hasCredentials(url) ? 1 : 0);
    pathnameStart = hostEnd;
  } else if (!url.hasOpaquePath && StringPrototypeStartsWith(url.path, "//")) {
    pathnameStart += 2;
  }
  if (url.port !== undefined) pathnameStart += ("" + url.port).length + 1;
  const searchStart = pathnameStart + url.path.length;
  const hashStart = searchStart + (url.query === undefined ? 0 : url.query.length + 1);
  return [
    protocolEnd,
    usernameEnd,
    hostStart,
    hostEnd,
    url.port ?? OMITTED,
    pathnameStart,
    url.query === undefined ? OMITTED : searchStart,
    url.hash === undefined ? OMITTED : hashStart,
    url.type,
  ];
};

const stripTrailingSpaces = (url) => {
  if (url.hasOpaquePath && url.hash === undefined && url.query === undefined) url.path = RegExpPrototypeExec(/^[^]*?(?= *$)/, url.path)[0];
};
const setHost = (url, value, isHostname) => {
  if (url.hasOpaquePath) return false;
  const input = removeTabOrNewline(StringPrototypeSlice(value, 0, findDelimiter(/#/, value)));
  const isFile = url.type === FILE;
  const end = isFile ? findDelimiter(/[/\\?]/, input) : findHostEnd(url, input);
  const view = StringPrototypeSlice(input, 0, end);
  const hasPort = !isFile && input[end] === ":";
  if (hasPort && (isHostname || view === "")) return false;
  if (view === "" && !isFile && (isSpecial(url) || hasCredentials(url) || url.port !== undefined)) return false;
  const host = view === "" ? "" : parseHost(url, view);
  if (host === undefined) return false;
  url.host = isFile && host === "localhost" ? "" : host;
  if (hasPort && isMatch(/^[0-9]/, StringPrototypeSlice(input, end + 1))) parsePort(url, StringPrototypeSlice(input, end + 1), false);
  return true;
};
const setPort = (url, value) => {
  if (cannotHaveCredentialsOrPort(url)) return false;
  if (value === "") {
    url.port = undefined;
    return true;
  }
  const input = removeTabOrNewline(value);
  return input === "" || (isMatch(/^[0-9]/, input) && parsePort(url, input, false) !== -1);
};
const setProtocol = (url, value) => {
  const input = removeTabOrNewline(value);
  if (input === "") return true;
  const match = RegExpPrototypeExec(/^([a-z][a-z0-9+.-]*)(?::|$)/i, input);
  if (match === null) return false;
  const scheme = StringPrototypeToLowerCase(match[1]);
  const type = getSchemeType(scheme);
  if (isSpecial(url) !== (type !== NOT_SPECIAL)) return false;
  if (type === FILE && (hasCredentials(url) || url.port !== undefined)) return false;
  if (url.type === FILE && url.host === "") return false;
  setScheme(url, scheme);
  if (isSpecial(url) && url.port === SPECIAL_PORTS[type]) url.port = undefined;
  return true;
};
const getPart = (value, mark, set) => (value === "" ? undefined : percentEncode(removeTabOrNewline(value[0] === mark ? StringPrototypeSlice(value, 1) : value), set));
// The order of urlUpdateActions in Node's lib/internal/url.js.
const UPDATES = [
  setProtocol,
  (url, value) => setHost(url, value, false),
  (url, value) => setHost(url, value, true),
  setPort,
  (url, value) => {
    if (cannotHaveCredentialsOrPort(url)) return false;
    url.username = percentEncode(value, USERINFO_SET);
    return true;
  },
  (url, value) => {
    if (cannotHaveCredentialsOrPort(url)) return false;
    url.password = percentEncode(value, USERINFO_SET);
    return true;
  },
  (url, value) => {
    if (url.hasOpaquePath) return false;
    url.path = "";
    parsePath(url, value);
    return true;
  },
  (url, value) => {
    url.query = getPart(value, "?", isSpecial(url) ? SPECIAL_QUERY_SET : QUERY_SET);
    stripTrailingSpaces(url);
    return true;
  },
  (url, value) => {
    url.hash = getPart(value, "#", FRAGMENT_SET);
    stripTrailingSpaces(url);
    return true;
  },
];
const HREF_ACTION = 9;

let components;
const publish = (url) => {
  components = getComponents(url);
  return getHref(url);
};
const throwInvalidUrl = (input, base) => {
  const error = ReflectConstruct(TypeError, ["Invalid URL"]);
  const define = (key, value) => ObjectDefineProperty(error, key, { __proto__: null, value, writable: true, configurable: true, enumerable: true });
  define("code", "ERR_INVALID_URL");
  define("input", StringPrototypeToWellFormed(input));
  if (base !== undefined) define("base", StringPrototypeToWellFormed(base));
  throw error;
};
const parseWithBase = (input, base) => {
  const parsedBase = base === undefined ? undefined : parseUrl(base);
  return base !== undefined && parsedBase === undefined ? undefined : parseUrl(input, parsedBase);
};
const convertDomain = (domain) => {
  const url = parseUrl("ws://x");
  return domain !== "" && setHost(url, encodeUtf8(domain), true) ? url.host : "";
};
const urlBinding = {
  // Reading the components drops them, so that the last parsed URL isn't a part of a model's state.
  get urlComponents() {
    const read = components;
    components = undefined;
    return read;
  },
  parse(input, base, isThrowing) {
    const url = parseWithBase(input, base);
    if (url !== undefined) return publish(url);
    if (isThrowing) throwInvalidUrl(input, base);
  },
  canParse: (input, base) => parseWithBase(input, base) !== undefined,
  update(href, action, value) {
    const url = parseUrl(action === HREF_ACTION ? value : href);
    if (url === undefined || (action !== HREF_ACTION && !UPDATES[action](url, encodeUtf8(value)))) return false;
    return publish(url);
  },
  pathToFileURL(path, isWindows, host) {
    let encoded = "file://";
    for (let index = 0; index < path.length; index++) {
      const code = StringPrototypeCharCodeAt(path, index);
      encoded += isWindows && path[index] === "\\" ? "/" : isMatch(PATH_CHARACTER, path[index]) ? "%" + HEX[code >> 4] + HEX[code & 15] : path[index];
    }
    const url = parseUrl(encoded);
    if (url === undefined) throwInvalidUrl(path);
    if (isWindows && host !== undefined && !setHost(url, encodeUtf8(host), true)) throwInvalidUrl(path, host);
    return publish(url);
  },
  domainToASCII: convertDomain,
  toASCII(host) {
    if (isMatch(/[^\0-\x7f]/, host)) unmodeled("url.parse of a non-ASCII host");
    return StringPrototypeToLowerCase(host);
  },
  format(href, hasHash, isUnicode, hasSearch, hasAuth) {
    const url = parseUrl(href);
    if (url === undefined) return href;
    if (!hasHash) url.hash = undefined;
    if (isUnicode && url.host !== undefined && isMatch(XN_LABEL, url.host)) unmodeled("url.format of an xn-- host in Unicode");
    if (!hasSearch) url.query = undefined;
    if (!hasAuth) {
      url.username = "";
      url.password = "";
    }
    return getHref(url);
  },
  domainToUnicode(domain) {
    const host = convertDomain(domain);
    if (isMatch(XN_LABEL, host)) unmodeled("url.domainToUnicode of an xn-- name");
    return host;
  },
};
`;
