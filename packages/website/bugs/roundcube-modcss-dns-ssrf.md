# Roundcube 1.7.7 CSS proxy bypasses its private-network filter via DNS hostnames and fetches internal services

`roundcube/roundcubemail:1.7.7-apache` (latest published release, tag `1.7.7` from 2026-11-23) decides whether to proxy an email's remote stylesheet through `utils/modcss` using `rcube_utils::is_local_url()`. That function only inspects literal IP addresses, `xip_ip()` wildcard-DNS helper hostnames (nip.io/sslip.io style), and a narrow hostname blocklist; it never resolves arbitrary hostnames. An attacker who supplies an HTML email with a stylesheet link whose hostname resolves to an internal address therefore makes the Roundcube server fetch that internal URL. The proxy performs the HTTP request before validating whether the response is CSS, giving blind SSRF to arbitrary internal HTTP endpoints and response-body disclosure when the endpoint returns CSS or CSS-like `text/plain`. Upstream fixed the issue in commit `dab623dce08d6cb6fb7104acfa3467957438d09d` (PR #10434, merged 2026-12-06), but no release after 1.7.7 contains the fix as of 2026-12-19.

## The bug

At tag `1.7.7` (commit `3b774bc6272db5eeb680a802d83eb75d86a6fbb6`), `program/actions/mail/index.php:1302` rewrites remote stylesheet links to the CSS proxy only when `rcube_utils::is_local_url()` returns false:

```php
if ($tag == 'link' && preg_match('/^https?:\/\//i', $attrib['href']) && !rcube_utils::is_local_url($attrib['href'])) {
    ...
    $attrib['href'] = $rcmail->url([
        'task' => 'utils',
        'action' => 'modcss',
        ...
    ]);
}
```

`program/lib/Roundcube/rcube_utils.php:428-475` `is_local_url()` parses the URL host. If the host is a literal IP, it checks private, loopback, link-local, CGNAT and related ranges. Otherwise it lowercases the host and compares it with `metadata.google.internal` and a `localhost` regex:

```php
if ($address = Factory::parseAddressString($host, $options)) {
    ...
    return self::is_ip_in_range($address, $nets);
}

// FIXME: Should we accept any non-fqdn hostnames?
$host = strtolower($host);
return $host == 'metadata.google.internal' || preg_match('/^localhost(\.localdomain)?\.?$/', $host);
```

Any other DNS name, such as `newsletter.attacker.test`, returns false even when it resolves to `172.26.0.2`, so Roundcube treats it as a safe external stylesheet and stores it for proxying. `program/actions/utils/modcss.php:35-61` then looks up the stored URL and calls Guzzle with no internal-network check:

```php
$realurl = $_SESSION['modcssurls'][$url];

// don't allow any other connections than http(s)
if (!preg_match('~^https?://~i', $realurl, $matches)) {
    $rcmail->output->sendExitError(403, 'Invalid URL');
}

...
$client = rcube::get_instance()->get_http_client($options);
$response = $client->get($realurl);
```

The request at line 61 happens before response validation at lines 82-109. A valid `text/css` (or CSS-like `text/plain`) response is sanitized and returned to the browser; any other content type still causes the internal request but ends in HTTP 404.

The official `roundcube/roundcubemail:1.7.7-apache` image (digest `sha256:8641bc68a66dac8929aef6782c32c18aa247413a0f0b571e16204039ad2e5497`, created 2026-12-17) was served on non-loopback `172.31.2.11:39635` on an isolated Docker network. An internal-only Python HTTP server had no host port published and was reachable from the Roundcube container under the network alias `newsletter.attacker.test` (and directly at its container IP `172.26.0.2:8080`). The test message contained four stylesheet links: literal IP and `localhost` negative controls, plus a DNS-hostname link returning `text/css` and a DNS-hostname link returning `text/plain`. After logging in as `victim@localhost` and opening the message with remote content allowed (`_safe=1`), the two negative-control links stayed direct and only the two hostname links were rewritten to `modcss`. Fetching the proxy links contacted the internal service from the Roundcube container and reflected the CSS marker:

```console
$ bash audit/repro/roundcube-modcss-dns-ssrf.sh
=== IMAGES
image=[roundcube/roundcubemail:1.7.7-apache] digest=roundcube/roundcubemail@sha256:8641bc68a66dac8929aef6782c32c18aa247413a0f0b571e16204039ad2e5497 id=sha256:8641bc68a66dac8929aef6782c32c18aa247413a0f0b571e16204039ad2e5497 created=2026-12-17T18:05:56.148565018Z
image=[greenmail/standalone:2.1.18] digest=greenmail/standalone@sha256:11ba29c211422f2fcceeec22b963fa7cec888a6737a754bfefaf45ea5098a73a id=sha256:11ba29c211422f2fcceeec22b963fa7cec888a6737a754bfefaf45ea5098a73a created=2026-12-13T13:00:39.760524627Z
image=[python:3.12-alpine] digest=python@sha256:3ed2b2d6f92e4b4fce1ae0ea0e6759f05799626387ec288962e947565ab7d3dc id=sha256:3ed2b2d6f92e4b4fce1ae0ea0e6759f05799626387ec288962e947565ab7d3dc created=2026-12-16T02:52:46.206191461Z
=== START LAB
internal_container_ip=172.26.0.2
roundcube_container_ip=172.26.0.4
dns_from_roundcube=172.26.0.2
vulnerable_modcss_config=23:    private const MAX_SIZE = 5 * 1024 * 1024;
=== SEND MAIL AND TRIGGER
smtp_sent=yes
roundcube_login_status=200
show_status=200 show_has_message=True
rendered_link=<link rel="shortcut icon" href="static.php/skins/elastic/images/favicon.ico?s=1795431776">
rendered_link=<link rel="stylesheet" href="static.php/skins/elastic/deps/bootstrap.min.css?s=1795431781">
rendered_link=<link rel="stylesheet" href="static.php/skins/elastic/styles/styles.min.css?s=1795431776">
rendered_link=<link rel="stylesheet" type="text/css" href="static.php/plugins/jqueryui/themes/elastic/jquery-ui.min.css?s=1795431776">
rendered_link=<link rel="stylesheet noopener" href="http://172.26.0.2:8080/internal/literal-ip.css" target="_blank">
rendered_link=<link rel="stylesheet noopener" href="http://localhost:8080/internal/localhost.css" target="_blank">
rendered_link=<link rel="stylesheet" href="/?_task=utils&amp;_action=modcss&amp;_u=TDHxfsYnKTuXwEj0&amp;_c=message-htmlpart1&amp;_p=v1">
rendered_link=<link rel="stylesheet" href="/?_task=utils&amp;_action=modcss&amp;_u=U3O7PbkdjnpwZ941&amp;_c=message-htmlpart1&amp;_p=v1">
modcss_link_count=2
modcss_fetch path=TDHxfsYnKTuXwEj0 status=200 content_type=text/css;charset=UTF-8 body='#messagehtmlpart1 #v1 internal-service-marker #messagehtmlpart1 p { color: rgb(1, 2, 3); }'
modcss_fetch path=U3O7PbkdjnpwZ941 status=404 content_type=text/html; charset=UTF-8 body='Invalid response returned by server'
literal_and_localhost_proxied=no
=== INTERNAL SERVICE REQUEST LOG
2026-12-19T01:39:13Z GET /internal/style.css from=172.26.0.4 host=newsletter.attacker.test:8080 ua=GuzzleHttp/7
2026-12-19T01:39:13Z GET /internal/plain-secret from=172.26.0.4 host=newsletter.attacker.test:8080 ua=GuzzleHttp/7
=== CHECKS
internal_requests_only_for_dns_hostname=yes
internal_request_count=2
=== BEFORE CLEANUP LISTENERS
LISTEN 0      4096                                127.0.0.1:3828       0.0.0.0:*
LISTEN 0      4096                              172.31.2.11:39635      0.0.0.0:*
host_port_8080_listening=no
=== CLEANUP VERIFICATION
containers_remaining=no
network_remaining=no
ports_closed=yes
```

An OSV query for `roundcube/roundcubemail` returned 10 advisories, all modified by 2026-04-14, none covering the CSS proxy hostname SSRF; the GitHub repository security advisories endpoint returned zero open advisories. GitHub Advisory Database contains two older Roundcube CSS-proxy advisories, `GHSA-6pvc-73xq-46hq` / `CVE-2026-74998` (missing response validation) and `GHSA-mpw2-q5qr-3w4j` / `CVE-2026-114731` (uncontrolled resource consumption), neither covering hostname-resolution SSRF; a search for `roundcube 1.7.7` returned no results, and NVD results for `roundcube` published 2026-11-20 through 2026-12-20 were two unrelated pre-1.7.4 fixes. PR #10434 has no issue comments or CVE reference, and GitHub releases still listed `1.7.7`, `1.6.22` and `1.7.6` as the newest tags, with `release-1.7` 59 commits ahead and containing the fix commit only on the branch.

Preconditions: the sender can deliver an HTML email to the victim; the victim opens it and allows remote content for the message. Roundcube's default `show_images` is `0` at `config/defaults.inc.php:1375`, so this normally requires one click ("Show remote content"); deployments that set `show_images=2` allow all remote resources and proxy automatically on open (`show_images=1` only allows known contacts/senders). The attacker must control or use a DNS hostname that resolves to the internal target from Roundcube's network, and the Roundcube server must be able to reach that target directly (redirects are disabled with `allow_redirects => false`). The honest CVSS 3.1 baseline for the demonstrated blind request plus CSS response disclosure is **4.7** (`AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:N/A:N`); counting possible GET side effects on internal endpoints as integrity impact gives **6.1** (`I:L`), and if an internal CSS endpoint exposes sensitive data it can reach **7.4** (`C:H/I:N/A:N`). The proof does not claim XSS.

## The model

A remote stylesheet URL whose hostname resolves to an internal address must not be fetched by the CSS proxy. The invariant: after the message is rendered and the proxy is invoked, the internal service is never contacted.

```ts
let remoteContentAllowed = false;
let attackerEmailOpened = false;
let linkHostIsHostname = false;
let hostnameResolvesToInternalAddress = false;
let literalOnlyFilterApproved = false;
let cssProxyRequestScheduled = false;
let internalServiceContacted = false;
let internalCssBodyReflected = false;

export function allowRemoteContentForMessage(): void {
  if (remoteContentAllowed) return;
  remoteContentAllowed = true;
}

export function openAttackerEmail(): void {
  if (!remoteContentAllowed || attackerEmailOpened) return;
  attackerEmailOpened = true;
}

export function useHostnameForStylesheetLink(): void {
  if (!attackerEmailOpened || linkHostIsHostname) return;
  linkHostIsHostname = true;
}

export function resolveHostnameToInternalAddress(): void {
  if (!linkHostIsHostname || hostnameResolvesToInternalAddress) return;
  hostnameResolvesToInternalAddress = true;
}

export function runLiteralOnlyLocalUrlFilter(): void {
  if (!hostnameResolvesToInternalAddress || literalOnlyFilterApproved) return;
  literalOnlyFilterApproved = true;
}

export function scheduleCssProxyRequest(): void {
  if (!literalOnlyFilterApproved || cssProxyRequestScheduled) return;
  cssProxyRequestScheduled = true;
}

export function contactInternalHttpService(): void {
  if (!cssProxyRequestScheduled || internalServiceContacted) return;
  internalServiceContacted = true;
}

export function reflectInternalCssBody(): void {
  if (!internalServiceContacted || internalCssBodyReflected) return;
  internalCssBodyReflected = true;
}

export function stylesheetProxyNeverReachesInternalService(): boolean {
  return !internalServiceContacted;
}
```

## What TLA-ts found

```text
Error: Invariant stylesheetProxyNeverReachesInternalService is violated.

State 1: <Initial predicate>
/\ remoteContentAllowed = FALSE
/\ attackerEmailOpened = FALSE
/\ linkHostIsHostname = FALSE
/\ hostnameResolvesToInternalAddress = FALSE
/\ literalOnlyFilterApproved = FALSE
/\ cssProxyRequestScheduled = FALSE
/\ internalServiceContacted = FALSE
/\ internalCssBodyReflected = FALSE

State 2: <allowRemoteContentForMessage>
/\ remoteContentAllowed = TRUE
/\ attackerEmailOpened = FALSE
/\ linkHostIsHostname = FALSE
/\ hostnameResolvesToInternalAddress = FALSE
/\ literalOnlyFilterApproved = FALSE
/\ cssProxyRequestScheduled = FALSE
/\ internalServiceContacted = FALSE
/\ internalCssBodyReflected = FALSE

State 3: <openAttackerEmail>
/\ remoteContentAllowed = TRUE
/\ attackerEmailOpened = TRUE
/\ linkHostIsHostname = FALSE
/\ hostnameResolvesToInternalAddress = FALSE
/\ literalOnlyFilterApproved = FALSE
/\ cssProxyRequestScheduled = FALSE
/\ internalServiceContacted = FALSE
/\ internalCssBodyReflected = FALSE

State 4: <useHostnameForStylesheetLink>
/\ remoteContentAllowed = TRUE
/\ attackerEmailOpened = TRUE
/\ linkHostIsHostname = TRUE
/\ hostnameResolvesToInternalAddress = FALSE
/\ literalOnlyFilterApproved = FALSE
/\ cssProxyRequestScheduled = FALSE
/\ internalServiceContacted = FALSE
/\ internalCssBodyReflected = FALSE

State 5: <resolveHostnameToInternalAddress>
/\ remoteContentAllowed = TRUE
/\ attackerEmailOpened = TRUE
/\ linkHostIsHostname = TRUE
/\ hostnameResolvesToInternalAddress = TRUE
/\ literalOnlyFilterApproved = FALSE
/\ cssProxyRequestScheduled = FALSE
/\ internalServiceContacted = FALSE
/\ internalCssBodyReflected = FALSE

State 6: <runLiteralOnlyLocalUrlFilter>
/\ remoteContentAllowed = TRUE
/\ attackerEmailOpened = TRUE
/\ linkHostIsHostname = TRUE
/\ hostnameResolvesToInternalAddress = TRUE
/\ literalOnlyFilterApproved = TRUE
/\ cssProxyRequestScheduled = FALSE
/\ internalServiceContacted = FALSE
/\ internalCssBodyReflected = FALSE

State 7: <scheduleCssProxyRequest>
/\ remoteContentAllowed = TRUE
/\ attackerEmailOpened = TRUE
/\ linkHostIsHostname = TRUE
/\ hostnameResolvesToInternalAddress = TRUE
/\ literalOnlyFilterApproved = TRUE
/\ cssProxyRequestScheduled = TRUE
/\ internalServiceContacted = FALSE
/\ internalCssBodyReflected = FALSE

State 8: <contactInternalHttpService>
/\ remoteContentAllowed = TRUE
/\ attackerEmailOpened = TRUE
/\ linkHostIsHostname = TRUE
/\ hostnameResolvesToInternalAddress = TRUE
/\ literalOnlyFilterApproved = TRUE
/\ cssProxyRequestScheduled = TRUE
/\ internalServiceContacted = TRUE
/\ internalCssBodyReflected = FALSE
```

## The fix

Upstream PR #10434 removes the local-URL shortcut, resolves every proxy target hostname, rejects non-public addresses through `rcube_utils::is_local_ip()`, and pins the resolved address for cURL. The core program diff from that commit:

```diff
diff --git a/program/actions/mail/index.php b/program/actions/mail/index.php
index 79edbb50c3..11e13056e3 100644
--- a/program/actions/mail/index.php
+++ b/program/actions/mail/index.php
@@ -1293,7 +1293,7 @@ public static function washtml_link_callback($tag, $attribs, $content, $washtml)
         if (isset($attrib['href'])) {
             $attrib['href'] = preg_replace('/[\x00-\x1F]/', '', $attrib['href']);

-            if ($tag == 'link' && preg_match('/^https?:\/\//i', $attrib['href']) && !rcube_utils::is_local_url($attrib['href'])) {
+            if ($tag == 'link' && preg_match('/^https?:\/\//i', $attrib['href'])) {
                 if (!($tempurl = array_search($attrib['href'], $_SESSION['modcssurls'] ?? [], true))) {
                     $tempurl = rcube_utils::random_bytes(16);
                     $_SESSION['modcssurls'][$tempurl] = $attrib['href'];
diff --git a/program/actions/utils/modcss.php b/program/actions/utils/modcss.php
index 828d5fd7f1..65462f78f2 100644
--- a/program/actions/utils/modcss.php
+++ b/program/actions/utils/modcss.php
@@ -18,9 +18,13 @@
  +-----------------------------------------------------------------------+
 */

+use GuzzleHttp\Psr7\StreamDecoratorTrait;
+use GuzzleHttp\Psr7\Utils;
+use Psr\Http\Message\StreamInterface;
+
 class rcmail_action_utils_modcss extends rcmail_action
 {
-    private const MAX_SIZE = 5 * 1024 * 1024;
+    private const MAX_SIZE = 1 * 1024 * 1024;

     /**
      * Request handler.
@@ -39,37 +43,84 @@ public function run($args = [])
             $rcmail->output->sendExitError(403, 'Unauthorized request');
         }

+        if (!function_exists('curl_exec')) {
+            rcube::raise_error('PHP curl extension not loaded', true, false);
+            $rcmail->output->sendExitError(403, 'Invalid URL');
+        }
+
         $realurl = $_SESSION['modcssurls'][$url];
+        $parsed = parse_url($realurl);
+
+        if (empty($parsed) || empty($parsed['host'])) {
+            $rcmail->output->sendExitError(403, 'Invalid URL');
+        }
+
+        $scheme = strtolower($parsed['scheme'] ?? 'http');
+        $host = $parsed['host'];
+        $port = $parsed['port'] ?? ($scheme == 'https' ? 443 : 80);

-        // don't allow any other connections than http(s)
-        if (!preg_match('~^https?://~i', $realurl, $matches)) {
+        // validate URL and don't allow any other connections than http(s)
+        if ($scheme != 'http' && $scheme != 'https') {
             $rcmail->output->sendExitError(403, 'Invalid URL');
         }

+        // allow only hosts that resolve to an IP address
+        if (!($ip = self::host2ip($host))) {
+            $rcmail->output->sendExitError(403, 'Invalid URL host');
+        }
+
+        // do not reach to a local network for security
+        // also skip non-parseable addresses
+        if (in_array(rcube_utils::is_local_ip($ip), [true, null], true)) {
+            $rcmail->output->sendExitError(403, 'Local network host');
+        }
+
+        // TODO: block access to self ($_SERVER['HTTP_HOST']?)
+
         $source = false;
         $ctype = null;

         try {
-            // Be strict, and limit the response size
+            // Note: We force CURL so we can do IP address pinning
+            $curl_options = [
+                \CURLOPT_MAXFILESIZE => self::MAX_SIZE,
+            ];
+
+            // An IP literal needs no name resolution. libcurl before 8.13
+            // also fails on a bracketed IPv6 host in CURLOPT_RESOLVE.
+            if (filter_var(trim($host, '[]'), \FILTER_VALIDATE_IP) === false) {
+                $curl_options[\CURLOPT_RESOLVE] = ["{$host}:{$port}:" . (str_contains($ip, ':') ? "[{$ip}]" : $ip)];
+            }
+
             $options = [
                 'allow_redirects' => false,
-                'read_timeout' => 10,
-                'stream' => true,
+                'timeout' => 10,
+                'stream' => false,
+                // CURLOPT_MAXFILESIZE stops a transfer of unknown size only with libcurl >= 8.4
+                'sink' => self::limited_sink(self::MAX_SIZE),
             ];

-            $client = rcube::get_instance()->get_http_client($options);
+            // Merge the options with the global configuration,
+            // keep the integer CURLOPT_* keys, our options win
+            $config = $options + ($rcmail->config->get('http_client') ?? []);
+            $config['curl'] = $curl_options + ($config['curl'] ?? []);
+
+            $client = rcube::get_instance()->get_http_client($config);
             $response = $client->get($realurl);

             $ctype = $response->getHeader('Content-Type');
             $ctype = !empty($ctype) ? $ctype[0] : '';

             $stream = $response->getBody();
+            if ($stream->isSeekable()) {
+                $stream->rewind();
+            }
             $source = '';
             while (!$stream->eof() && strlen($source) < self::MAX_SIZE) {
                 $source .= $stream->read(1024);
             }
             $stream->close();
-        } catch (\Exception $e) {
+        } catch (\Throwable $e) {
             rcube::raise_error($e, true, false);
         }

@@ -107,4 +158,73 @@ private static function is_valid_css(string $source, $ctype): bool
             && str_contains($source, '}')
             && str_contains($source, ':');
     }
+
+    /**
+     * Temp stream that stores at most $max bytes. On a longer body the short
+     * write makes curl abort the transfer (CURLE_WRITE_ERROR).
+     */
+    private static function limited_sink(int $max): StreamInterface
+    {
+        return new class(Utils::streamFor(fopen('php://temp', 'w+')), $max) implements StreamInterface {
+            use StreamDecoratorTrait;
+
+            /** @var StreamInterface */
+            private $stream;
+
+            /** @var int */
+            private $written = 0;
+
+            /** @var int */
+            private $max;
+
+            public function __construct(StreamInterface $stream, int $max)
+            {
+                $this->stream = $stream;
+                $this->max = $max;
+            }
+
+            #[\Override]
+            public function write($string): int
+            {
+                $this->written += strlen($string);
+
+                return $this->written > $this->max ? 0 : $this->stream->write($string);
+            }
+        };
+    }
+
+    /**
+     * Resolve hostname into an IP address
+     */
+    private static function host2ip($host): ?string
+    {
+        if (!empty($host)) {
+            $host = trim($host, '[]');
+
+            // Is it already a valid IP address?
+            if (inet_pton($host) !== false) {
+                return $host;
+            }
+
+            // Find IPv4 address
+            if (($ip = gethostbyname($host)) && $ip !== $host) {
+                return $ip;
+            }
+
+            // Find IPv6 address (ignore warnings)
+            set_error_handler(static function () {}, \E_WARNING);
+            $dns = dns_get_record($host, \DNS_AAAA);
+            restore_error_handler();
+
+            if ($dns) {
+                foreach ($dns as $record) {
+                    if ($record['type'] == 'AAAA') {
+                        return $record['ipv6'];
+                    }
+                }
+            }
+        }
+
+        return null;
+    }
 }
diff --git a/program/lib/Roundcube/rcube_utils.php b/program/lib/Roundcube/rcube_utils.php
index 1bb0b8c17f..f94d740e40 100644
--- a/program/lib/Roundcube/rcube_utils.php
+++ b/program/lib/Roundcube/rcube_utils.php
@@ -419,62 +419,22 @@ public static function html_identifier($str, $encode = false)
     }

     /**
-     * Check if an URL point to a local network location.
-     *
-     * @param string $url
-     *
-     * @return bool
+     * Check if IPv4 or IPv6 address is a local network address.
      */
-    public static function is_local_url($url)
+    public static function is_local_ip(string $ip): ?bool
     {
-        $host = parse_url($url, \PHP_URL_HOST);
+        $options = ParseStringFlag::IPV4_MAYBE_NON_DECIMAL
+            | ParseStringFlag::IPV4SUBNET_MAYBE_COMPACT
+            | ParseStringFlag::IPV4ADDRESS_MAYBE_NON_QUAD_DOTTED
+            | ParseStringFlag::MAY_INCLUDE_ZONEID;

-        if (is_string($host)) {
-            $options = ParseStringFlag::IPV4_MAYBE_NON_DECIMAL
-                | ParseStringFlag::IPV4SUBNET_MAYBE_COMPACT
-                | ParseStringFlag::IPV4ADDRESS_MAYBE_NON_QUAD_DOTTED
-                | ParseStringFlag::MAY_INCLUDE_ZONEID;
+        $ip = trim($ip, '[].');

-            $host = trim($host, '[].');
-
-            if ($xip = self::xip_ip($host)) {
-                $host = $xip;
-            }
-
-            // TODO: This is pretty fast, but a single message can contain multiple links
-            // to the same target, maybe we should do some in-memory caching.
-            if ($address = Factory::parseAddressString($host, $options)) {
-                $nets = [
-                    '0.0.0.0',
-                    '127.0.0.0/8',    // loopback
-                    '10.0.0.0/8',     // RFC1918
-                    '172.16.0.0/12',  // RFC1918
-                    '192.168.0.0/16', // RFC1918
-                    '169.254.0.0/16', // link-local / cloud metadata
-                    '100.64.0.0/10',  // RFC6598: Shared Address Space (carrier-grade NAT)
-                    '::1/128',
-                    '::/128',
-                    'fc00::/7',
-                    'fe80::/10',      // IPv6 link-local
-                    '::ffff:0:0/96',  // RFC5156
-                    '64:ff9b::/96',   // RFC 6052 NAT64 (maps IPv4 incl. private ranges into IPv6)
-                    '64:ff9b:1::/48',  // (RFC 8215 local-use NAT64)
-                ];
-
-                // Extract embedded IPv4 address
-                if ($address instanceof \IPLib\Address\IPv6 && ($embedded = $address->toIPv4())) {
-                    $address = $embedded;
-                }
-
-                return self::is_ip_in_range($address, $nets);
-            }
-
-            // FIXME: Should we accept any non-fqdn hostnames?
-            $host = strtolower($host);
-            return $host == 'metadata.google.internal' || preg_match('/^localhost(\.localdomain)?\.?$/', $host);
+        if ($address = Factory::parseAddressString($ip, $options)) {
+            return $address->getRangeType() != \IPLib\Range\Type::T_PUBLIC;
         }

-        return false;
+        return null;
     }

     /**
@@ -509,64 +469,6 @@ private static function is_ip_in_range($ip, array $whitelist): bool
         return false;
     }

-    /**
-     * Extract IP address from a nip.io/sslip.io-style fqdn
-     *
-     * @return ?string IP address if found
-     */
-    private static function xip_ip(string $host)
-    {
-        if (!preg_match('/\.(backname\.io|fdns\.uk|ipq\.co|nip\.io|sslip\.io|traefik\.me)$/i', $host)) {
-            return null;
-        }
-
-        // IPv4 dash-separated
-        $ipv4REDashes = '/(^|[.-])(((25[0-5]|(2[0-4]|1\d|[1-9])?\d)\-){3}(25[0-5]|(2[0-4]|1\d|[1-9])?\d))($|[.-])/';
-        if (preg_match($ipv4REDashes, $host, $m)) {
-            return str_replace('-', '.', $m[2]);
-        }
-
-        // IPv4 dot-separated
-        $ipv4REDots = '/(^|[.-])(((25[0-5]|(2[0-4]|1\d|[1-9])?\d)\.){3}(25[0-5]|(2[0-4]|1\d|[1-9])?\d))($|[.-])/';
-        if (preg_match($ipv4REDots, $host, $m)) {
-            return str_replace('-', '.', $m[2]);
-        }
-
-        // IPv4 hex
-        $ipv4REHex = '/(^|[.-])([[:xdigit:]]{8})($|[.-])/';
-        if (preg_match($ipv4REHex, $host, $m)) {
-            return long2ip(base_convert($m[2], 16, 10));
-        }
-
-        // IPv6 dash-separated
-        $ipv6RE = '/(^|[.-])(([[:xdigit:]]{1,4}-){7}[[:xdigit:]]{1,4}|([[:xdigit:]]{1,4}-){1,7}-'
-            . '|([[:xdigit:]]{1,4}-){1,6}-[[:xdigit:]]{1,4}|([[:xdigit:]]{1,4}-){1,5}(-[[:xdigit:]]{1,4}){1,2}'
-            . '|([[:xdigit:]]{1,4}-){1,4}(-[[:xdigit:]]{1,4}){1,3}|([[:xdigit:]]{1,4}-){1,3}(-[[:xdigit:]]{1,4}){1,4}'
-            . '|([[:xdigit:]]{1,4}-){1,2}(-[[:xdigit:]]{1,4}){1,5}|[[:xdigit:]]{1,4}-((-[[:xdigit:]]{1,4}){1,6})'
-            . '|-((-[[:xdigit:]]{1,4}){1,7}|-)|fe80-(-[[:xdigit:]]{0,4}){0,4}%[\da-zA-Z]+'
-            . '|--(ffff(-0{1,4})?-)?((25[0-5]|(2[0-4]|1?\d)?\d)\.){3}(25[0-5]|(2[0-4]|1?\d)?\d)'
-            . '|([[:xdigit:]]{1,4}-){1,4}-((25[0-5]|(2[0-4]|1?\d)?\d)\.){3}(25[0-5]|(2[0-4]|1?\d)?\d))($|[.-])/';
-        if (preg_match($ipv6RE, $host, $m)) {
-            return str_replace('-', ':', $m[2]);
-        }
-
-        // IPv6 dot-separated (backname.io)
-        $ipv6REDots = '/(^|\.)(([[:xdigit:]]{1,4}\.){7}[[:xdigit:]]{1,4})($|\.)/';
-        if (preg_match($ipv6REDots, $host, $m)) {
-            return str_replace('.', ':', $m[2]);
-        }
-
-        // IPv6 hex
-        $ipv6REHex = '/(^|\.)([[:xdigit:]]{32})($|\.)/';
-        if (preg_match($ipv6REHex, $host, $m)) {
-            $words = str_split($m[2], 2);
-            $words = array_map('hex2bin', $words);
-            return (string) \IPLib\Address\IPv6::fromWords($words);
-        }
-
-        return null;
-    }
-
     /**
      * Replace all css definitions with #container [def]
      * and remove css-inlined scripting, make position style safe
```
