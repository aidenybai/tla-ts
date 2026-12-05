export const URL_BINDING = `const {
  ArrayPrototypeIncludes,
  ArrayPrototypeJoin,
  ArrayPrototypePop,
  ArrayPrototypePush,
  ArrayPrototypeUnshift,
  MathFloor,
  NumberParseInt,
  NumberPrototypeToString,
  RegExpPrototypeExec,
  String,
  StringFromCharCode,
  StringFromCodePoint,
  StringPrototypeCharCodeAt,
  StringPrototypeCodePointAt,
  StringPrototypeIncludes,
  StringPrototypeSlice,
  StringPrototypeStartsWith,
  StringPrototypeToLowerCase,
  StringPrototypeToUpperCase,
  TypeError,
  Uint32Array,
} = primordials;
const unparsed = () => callHost("tla-ts:unmodeled:URL parser on this URL");
const SCHEMES = { __proto__: null, http: 0, https: 2, ws: 3, ftp: 4, wss: 5, file: 6 };
const PORTS = { __proto__: null, http: 80, https: 443, ws: 80, ftp: 21, wss: 443 };
const FORBIDDEN_HOST = "\\0\\t\\n\\r #/:<>?@[\\\\]^|";
const OMITTED = 4294967295;
const isAlpha = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isDigit = (c) => c >= 48 && c <= 57;
const isHex = (c) => isDigit(c) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
const isDriveLetter = (text) =>
  text.length === 2 && isAlpha(StringPrototypeCharCodeAt(text, 0)) && (text[1] === ":" || text[1] === "|");
const startsWithDriveLetter = (points, pointer) =>
  points.length - pointer >= 2 &&
  isAlpha(points[pointer]) &&
  (points[pointer + 1] === 58 || points[pointer + 1] === 124) &&
  (points.length - pointer === 2 || ArrayPrototypeIncludes([47, 92, 63, 35], points[pointer + 2]));
const isSingleDot = (text) => text === "." || StringPrototypeToLowerCase(text) === "%2e";
const isDoubleDot = (text) =>
  ArrayPrototypeIncludes(["..", ".%2e", "%2e.", "%2e%2e"], StringPrototypeToLowerCase(text));
const hex = (byte) => "%" + (byte < 16 ? "0" : "") + StringPrototypeToUpperCase(NumberPrototypeToString(byte, 16));
const encodePoint = (point, set) => {
  if (point > 126 || point < 32) {
    if (point < 128) return hex(point);
    const bytes =
      point < 2048
        ? [192 | (point >> 6), 128 | (point & 63)]
        : point < 65536
          ? [224 | (point >> 12), 128 | ((point >> 6) & 63), 128 | (point & 63)]
          : [240 | (point >> 18), 128 | ((point >> 12) & 63), 128 | ((point >> 6) & 63), 128 | (point & 63)];
    let text = "";
    for (let index = 0; index < bytes.length; index++) text += hex(bytes[index]);
    return text;
  }
  const text = StringFromCharCode(point);
  return StringPrototypeIncludes(set, text) ? hex(point) : text;
};
const FRAGMENT_SET = ' "<>\`';
const QUERY_SET = ' "#<>';
const SPECIAL_QUERY_SET = " \\"#<>'";
const PATH_SET = ' "#<>?^\`{}';
const USERINFO_SET = ' "#<>?^\`{}/:;=@[\\\\]|';
const toPoints = (text) => {
  const points = [];
  for (let index = 0; index < text.length; index++) {
    const point = StringPrototypeCodePointAt(text, index);
    ArrayPrototypePush(points, point);
    if (point > 0xffff) index++;
  }
  return points;
};
const encodePoints = (text, set) => {
  const points = toPoints(text);
  let encoded = "";
  for (let index = 0; index < points.length; index++) encoded += encodePoint(points[index], set);
  return encoded;
};
const splitDots = (text) => {
  const parts = [];
  let start = 0;
  for (let index = 0; index <= text.length; index++) {
    if (index === text.length || text[index] === ".") {
      ArrayPrototypePush(parts, StringPrototypeSlice(text, start, index));
      start = index + 1;
    }
  }
  return parts;
};
const getPoints = (input) => {
  const points = [];
  for (let index = 0; index < input.length; index++) {
    const unit = StringPrototypeCharCodeAt(input, index);
    const next = StringPrototypeCharCodeAt(input, index + 1);
    if (unit >= 0xd800 && unit <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      ArrayPrototypePush(points, (unit - 0xd800) * 1024 + next - 0xdc00 + 0x10000);
      index++;
    } else {
      ArrayPrototypePush(points, unit >= 0xd800 && unit <= 0xdfff ? 0xfffd : unit);
    }
  }
  let start = 0;
  let end = points.length;
  while (start < end && points[start] <= 32) start++;
  while (end > start && points[end - 1] <= 32) end--;
  const kept = [];
  for (let index = start; index < end; index++) {
    if (points[index] !== 9 && points[index] !== 10 && points[index] !== 13) ArrayPrototypePush(kept, points[index]);
  }
  return kept;
};
const parseNumber = (input) => {
  if (input === "") return undefined;
  const isHexadecimal = input.length >= 2 && input[0] === "0" && (input[1] === "x" || input[1] === "X");
  const radix = isHexadecimal ? 16 : input.length >= 2 && input[0] === "0" ? 8 : 10;
  const digits = isHexadecimal ? StringPrototypeSlice(input, 2) : radix === 8 ? StringPrototypeSlice(input, 1) : input;
  if (digits === "") return 0;
  const pattern = radix === 16 ? /^[0-9a-fA-F]+$/ : radix === 8 ? /^[0-7]+$/ : /^[0-9]+$/;
  return RegExpPrototypeExec(pattern, digits) !== null ? NumberParseInt(digits, radix) : undefined;
};
const endsInNumber = (input) => {
  const parts = splitDots(input);
  if (parts[parts.length - 1] === "") {
    if (parts.length === 1) return false;
    ArrayPrototypePop(parts);
  }
  const last = parts[parts.length - 1];
  return (last !== "" && RegExpPrototypeExec(/^[0-9]+$/, last) !== null) || parseNumber(last) !== undefined;
};
const parseIPv4 = (input) => {
  const parts = splitDots(input);
  if (parts[parts.length - 1] === "" && parts.length > 1) ArrayPrototypePop(parts);
  if (parts.length > 4) return undefined;
  const numbers = [];
  for (let index = 0; index < parts.length; index++) {
    const number = parseNumber(parts[index]);
    if (number === undefined) return undefined;
    ArrayPrototypePush(numbers, number);
  }
  for (let index = 0; index < numbers.length - 1; index++) if (numbers[index] > 255) return undefined;
  if (numbers[numbers.length - 1] >= 256 ** (5 - numbers.length)) return undefined;
  let address = numbers[numbers.length - 1];
  for (let index = 0; index < numbers.length - 1; index++) address += numbers[index] * 256 ** (3 - index);
  const octets = [];
  for (let index = 0; index < 4; index++) {
    ArrayPrototypeUnshift(octets, String(address % 256));
    address = MathFloor(address / 256);
  }
  return ArrayPrototypeJoin(octets, ".");
};
const parseHost = (input, isOpaque) => {
  if (input[0] === "[") unparsed();
  if (isOpaque) {
    for (let index = 0; index < input.length; index++) if (StringPrototypeIncludes(FORBIDDEN_HOST, input[index])) return undefined;
    return encodePoints(input, "");
  }
  for (let index = 0; index < input.length; index++) {
    const code = StringPrototypeCharCodeAt(input, index);
    if (code > 127) unparsed();
    if (code === 37) {
      if (!isHex(StringPrototypeCharCodeAt(input, index + 1)) || !isHex(StringPrototypeCharCodeAt(input, index + 2))) return undefined;
      if (NumberParseInt(StringPrototypeSlice(input, index + 1, index + 3), 16) > 127) unparsed();
    }
  }
  let decoded = "";
  for (let index = 0; index < input.length; index++) {
    if (input[index] === "%") {
      decoded += StringFromCharCode(NumberParseInt(StringPrototypeSlice(input, index + 1, index + 3), 16));
      index += 2;
    } else {
      decoded += input[index];
    }
  }
  const domain = StringPrototypeToLowerCase(decoded);
  const labels = splitDots(domain);
  for (let index = 0; index < labels.length; index++) if (StringPrototypeStartsWith(labels[index], "xn--")) unparsed();
  if (domain === "") return undefined;
  for (let index = 0; index < domain.length; index++) {
    const code = StringPrototypeCharCodeAt(domain, index);
    if (code <= 32 || code === 37 || code === 127 || StringPrototypeIncludes(FORBIDDEN_HOST, domain[index])) return undefined;
  }
  return endsInNumber(domain) ? parseIPv4(domain) : domain;
};
const shorten = (url) => {
  if (url.scheme === "file" && url.path.length === 1 && RegExpPrototypeExec(/^[A-Za-z]:$/, url.path[0]) !== null) return;
  ArrayPrototypePop(url.path);
};
const copyPath = (path) => {
  const copy = [];
  for (let index = 0; index < path.length; index++) ArrayPrototypePush(copy, path[index]);
  return copy;
};
const parseRecord = (input, base) => {
  const points = getPoints(input);
  const url = { scheme: "", username: "", password: "", host: null, port: null, path: [], query: null, fragment: null };
  let state = "scheme start";
  let buffer = "";
  let isAtSign = false;
  let isBrackets = false;
  let isPassword = false;
  const isSpecial = () => url.scheme in SCHEMES;
  const isSlash = (c) => c === 47 || (isSpecial() && c === 92);
  for (let pointer = 0; pointer <= points.length; pointer++) {
    const c = points[pointer];
    const char = c === undefined ? "" : StringFromCodePoint(c);
    const isEnd = c === undefined;
    switch (state) {
      case "scheme start":
        if (!isEnd && isAlpha(c)) {
          buffer += StringPrototypeToLowerCase(char);
          state = "scheme";
        } else {
          state = "no scheme";
          pointer--;
        }
        break;
      case "scheme":
        if (!isEnd && (isAlpha(c) || isDigit(c) || c === 43 || c === 45 || c === 46)) {
          buffer += StringPrototypeToLowerCase(char);
        } else if (c === 58) {
          url.scheme = buffer;
          buffer = "";
          if (url.scheme === "file") {
            state = "file";
          } else if (isSpecial() && base !== undefined && base.scheme === url.scheme) {
            state = "special relative or authority";
          } else if (isSpecial()) {
            state = "special authority slashes";
          } else if (points[pointer + 1] === 47) {
            state = "path or authority";
            pointer++;
          } else {
            url.path = "";
            state = "opaque path";
          }
        } else {
          buffer = "";
          state = "no scheme";
          pointer = -1;
        }
        break;
      case "no scheme":
        if (base === undefined || (typeof base.path === "string" && c !== 35)) return undefined;
        if (typeof base.path === "string") {
          url.scheme = base.scheme;
          url.path = base.path;
          url.query = base.query;
          url.fragment = "";
          state = "fragment";
        } else {
          state = base.scheme === "file" ? "file" : "relative";
          pointer--;
        }
        break;
      case "special relative or authority":
        if (c === 47 && points[pointer + 1] === 47) {
          state = "special authority ignore slashes";
          pointer++;
        } else {
          state = "relative";
          pointer--;
        }
        break;
      case "path or authority":
        if (c === 47) {
          state = "authority";
        } else {
          state = "path";
          pointer--;
        }
        break;
      case "relative":
        url.scheme = base.scheme;
        if (isSlash(c)) {
          state = "relative slash";
        } else {
          url.username = base.username;
          url.password = base.password;
          url.host = base.host;
          url.port = base.port;
          url.path = copyPath(base.path);
          url.query = base.query;
          if (c === 63) {
            url.query = "";
            state = "query";
          } else if (c === 35) {
            url.fragment = "";
            state = "fragment";
          } else if (!isEnd) {
            url.query = null;
            shorten(url);
            state = "path";
            pointer--;
          }
        }
        break;
      case "relative slash":
        if (isSpecial() && (c === 47 || c === 92)) {
          state = "special authority ignore slashes";
        } else if (c === 47) {
          state = "authority";
        } else {
          url.username = base.username;
          url.password = base.password;
          url.host = base.host;
          url.port = base.port;
          state = "path";
          pointer--;
        }
        break;
      case "special authority slashes":
        state = "special authority ignore slashes";
        if (c === 47 && points[pointer + 1] === 47) pointer++;
        else pointer--;
        break;
      case "special authority ignore slashes":
        if (c !== 47 && c !== 92) {
          state = "authority";
          pointer--;
        }
        break;
      case "authority":
        if (c === 64) {
          if (isAtSign) buffer = "%40" + buffer;
          isAtSign = true;
          const points = toPoints(buffer);
          for (let index = 0; index < points.length; index++) {
            const point = points[index];
            if (point === 58 && !isPassword) {
              isPassword = true;
              continue;
            }
            const encoded = encodePoint(point, USERINFO_SET);
            if (isPassword) url.password += encoded;
            else url.username += encoded;
          }
          buffer = "";
        } else if (isEnd || isSlash(c) || c === 63 || c === 35) {
          if (isAtSign && buffer === "") return undefined;
          pointer -= toPoints(buffer).length + 1;
          buffer = "";
          state = "host";
        } else {
          buffer += char;
        }
        break;
      case "host":
        if (c === 58 && !isBrackets) {
          if (buffer === "") return undefined;
          const host = parseHost(buffer, !isSpecial());
          if (host === undefined) return undefined;
          url.host = host;
          buffer = "";
          state = "port";
        } else if (isEnd || isSlash(c) || c === 63 || c === 35) {
          pointer--;
          if (isSpecial() && buffer === "") return undefined;
          const host = parseHost(buffer, !isSpecial());
          if (host === undefined) return undefined;
          url.host = host;
          buffer = "";
          state = "path start";
        } else {
          if (c === 91) isBrackets = true;
          if (c === 93) isBrackets = false;
          buffer += char;
        }
        break;
      case "port":
        if (!isEnd && isDigit(c)) {
          buffer += char;
        } else if (isEnd || isSlash(c) || c === 63 || c === 35) {
          if (buffer !== "") {
            const port = NumberParseInt(buffer, 10);
            if (port > 65535) return undefined;
            url.port = PORTS[url.scheme] === port ? null : port;
            buffer = "";
          }
          state = "path start";
          pointer--;
        } else {
          return undefined;
        }
        break;
      case "file":
        url.scheme = "file";
        url.host = "";
        if (c === 47 || c === 92) {
          state = "file slash";
        } else if (base !== undefined && base.scheme === "file") {
          url.host = base.host;
          url.path = copyPath(base.path);
          url.query = base.query;
          if (c === 63) {
            url.query = "";
            state = "query";
          } else if (c === 35) {
            url.fragment = "";
            state = "fragment";
          } else if (!isEnd) {
            url.query = null;
            if (!startsWithDriveLetter(points, pointer)) shorten(url);
            else url.path = [];
            state = "path";
            pointer--;
          }
        } else {
          state = "path";
          pointer--;
        }
        break;
      case "file slash":
        if (c === 47 || c === 92) {
          state = "file host";
        } else {
          if (base !== undefined && base.scheme === "file") {
            url.host = base.host;
            if (!startsWithDriveLetter(points, pointer) && RegExpPrototypeExec(/^[A-Za-z]:$/, base.path[0] ?? "") !== null) {
              ArrayPrototypePush(url.path, base.path[0]);
            }
          }
          state = "path";
          pointer--;
        }
        break;
      case "file host":
        if (isEnd || c === 47 || c === 92 || c === 63 || c === 35) {
          pointer--;
          if (isDriveLetter(buffer)) {
            state = "path";
          } else if (buffer === "") {
            url.host = "";
            state = "path start";
          } else {
            const host = parseHost(buffer, false);
            if (host === undefined) return undefined;
            url.host = host === "localhost" ? "" : host;
            buffer = "";
            state = "path start";
          }
        } else {
          buffer += char;
        }
        break;
      case "path start":
        if (isSpecial()) {
          state = "path";
          if (c !== 47 && c !== 92) pointer--;
        } else if (c === 63) {
          url.query = "";
          state = "query";
        } else if (c === 35) {
          url.fragment = "";
          state = "fragment";
        } else if (!isEnd) {
          state = "path";
          if (c !== 47) pointer--;
        }
        break;
      case "path":
        if (isEnd || isSlash(c) || c === 63 || c === 35) {
          if (isDoubleDot(buffer)) {
            shorten(url);
            if (!isSlash(c)) ArrayPrototypePush(url.path, "");
          } else if (isSingleDot(buffer) && !isSlash(c)) {
            ArrayPrototypePush(url.path, "");
          } else if (!isSingleDot(buffer)) {
            if (url.scheme === "file" && url.path.length === 0 && isDriveLetter(buffer)) {
              buffer = buffer[0] + ":";
            }
            ArrayPrototypePush(url.path, buffer);
          }
          buffer = "";
          if (c === 63) {
            url.query = "";
            state = "query";
          }
          if (c === 35) {
            url.fragment = "";
            state = "fragment";
          }
        } else {
          buffer += encodePoint(c, PATH_SET);
        }
        break;
      case "opaque path":
        if (c === 63) {
          url.query = "";
          state = "query";
        } else if (c === 35) {
          url.fragment = "";
          state = "fragment";
        } else if (c === 32) {
          unparsed();
        } else if (!isEnd) {
          url.path += encodePoint(c, "");
        }
        break;
      case "query":
        if (c === 35 || isEnd) {
          const set = isSpecial() ? SPECIAL_QUERY_SET : QUERY_SET;
          url.query += encodePoints(buffer, set);
          buffer = "";
          if (c === 35) {
            url.fragment = "";
            state = "fragment";
          }
        } else {
          buffer += char;
        }
        break;
      case "fragment":
        if (!isEnd) url.fragment += encodePoint(c, FRAGMENT_SET);
        break;
    }
  }
  return url;
};
const urlComponents = new Uint32Array(9);
const serialize = (url) => {
  const isOpaque = typeof url.path === "string";
  if (url.host === null && !isOpaque && url.path.length > 1 && url.path[0] === "") unparsed();
  const protocolEnd = url.scheme.length + 1;
  let href = url.scheme + ":";
  let usernameEnd = protocolEnd;
  let hostStart = protocolEnd;
  let hostEnd = protocolEnd;
  let port = OMITTED;
  if (url.host !== null) {
    href += "//";
    const isCredentials = url.username !== "" || url.password !== "";
    href += url.username;
    usernameEnd = href.length;
    if (url.password !== "") href += ":" + url.password;
    hostStart = href.length;
    if (isCredentials) href += "@";
    href += url.host;
    hostEnd = href.length;
    if (url.port !== null) {
      href += ":" + url.port;
      port = url.port;
    }
  }
  const pathnameStart = href.length;
  if (isOpaque) href += url.path;
  else for (let index = 0; index < url.path.length; index++) href += "/" + url.path[index];
  const searchStart = url.query === null ? OMITTED : href.length;
  if (url.query !== null) href += "?" + url.query;
  const hashStart = url.fragment === null ? OMITTED : href.length;
  if (url.fragment !== null) href += "#" + url.fragment;
  const components = [protocolEnd, usernameEnd, hostStart, hostEnd, port, pathnameStart, searchStart, hashStart, SCHEMES[url.scheme] ?? 1];
  return { href, components };
};
const throwInvalid = (input, base) => {
  const error = new TypeError("Invalid URL");
  error.code = "ERR_INVALID_URL";
  error.input = input;
  if (base !== undefined) error.base = base;
  throw error;
};
const parse = (input, base, isRaising) => {
  const baseRecord = typeof base === "string" ? parseRecord(base, undefined) : undefined;
  if (typeof base === "string" && baseRecord === undefined) {
    if (isRaising) throwInvalid(input, base);
    return undefined;
  }
  const record = parseRecord(input, baseRecord);
  if (record === undefined) {
    if (isRaising) throwInvalid(input, typeof base === "string" ? base : undefined);
    return undefined;
  }
  const result = serialize(record);
  for (let index = 0; index < 9; index++) urlComponents[index] = result.components[index];
  return result.href;
};
const canParse = (input, base) => {
  const baseRecord = base === undefined ? undefined : parseRecord(base, undefined);
  return (base === undefined || baseRecord !== undefined) && parseRecord(input, baseRecord) !== undefined;
};
const PATH_ESCAPES = { __proto__: null, 0: "%00", 9: "%09", 10: "%0A", 13: "%0D", 32: "%20", 34: "%22", 35: "%23", 37: "%25", 63: "%3F", 91: "%5B", 92: "%5C", 93: "%5D", 94: "%5E", 124: "%7C", 126: "%7E" };
const pathToFileURL = (input, isWindows) => {
  if (isWindows) leave();
  let encoded = "file://";
  for (let index = 0; index < input.length; index++) {
    const code = StringPrototypeCharCodeAt(input, index);
    encoded += code > 126 ? input[index] : (PATH_ESCAPES[code] ?? input[index]);
  }
  const record = parseRecord(encoded, undefined);
  if (record === undefined) throwInvalid(input, undefined);
  const result = serialize(record);
  for (let index = 0; index < 9; index++) urlComponents[index] = result.components[index];
  return result.href;
};
module.exports = stopAtMissing({ parse, canParse, pathToFileURL, urlComponents });
`;
