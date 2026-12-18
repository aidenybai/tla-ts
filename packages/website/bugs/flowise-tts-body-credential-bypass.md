# Flowise 3.1.4 still accepts unauthenticated TTS credential IDs, bypassing the 3.1.0 fix for GHSA-5fw2-mwhh-9947

`flowise@3.1.4` is the latest npm release of Flowise, and OSV says the unauthenticated TTS credential-ID bug `GHSA-5fw2-mwhh-9947` / `CVE-2026-41279` was fixed in `3.1.0`. The published `3.1.4` package still whitelists `POST /api/v1/text-to-speech/generate` and still accepts attacker-controlled `provider` and `credentialId` from the request body when `chatflowId` is omitted. The controller passes that credential ID to `convertTextToSpeechStream`, which looks up the credential globally by UUID and uses the decrypted OpenAI or ElevenLabs key. The same package also returns the full chatflow object from the public-chatflow endpoint, including `textToSpeech` and `speechToText` columns that contain `credentialId`. Upstream `main` still has the same body-credential branch.

## The bug

The exact `flowise@3.1.4` tarball in `dist/controllers/text-to-speech/index.js:13-79` accepts body fields and skips all chatflow and ownership checks when `chatflowId` is absent:

```js
const { chatId, chatflowId, chatMessageId, text, provider: bodyProvider, credentialId: bodyCredentialId, voice: bodyVoice, model: bodyModel } = req.body;
...
let provider, credentialId, voice, model;
if (chatflowId) {
    ...
    const ttsConfig = JSON.parse(chatflow.textToSpeech);
    ...
}
else {
    // Use TTS config from request body
    provider = bodyProvider;
    credentialId = bodyCredentialId;
    voice = bodyVoice;
    model = bodyModel;
}
```

`dist/utils/constants.js:49-50` lists both TTS routes in `WHITELIST_URLS`, so the server's central gate skips API-key and JWT authentication for them. The handler then builds a config with the body credential (`index.js:74-79`) and calls `convertTextToSpeechStream` (`index.js:84-85`). In `flowise-components@3.1.4`, `dist/src/textToSpeech.js:15-33` calls `getCredentialData(credentialId, options)` and passes the decrypted `openAIApiKey` to the OpenAI client (or `elevenLabsApiKey` to `ElevenLabsClient` at `:51-59`). `dist/src/utils.js:667-681` looks up `Credential` with `findOneBy({ id: selectedCredentialId })` and decrypts it, with no workspace or ownership filter.

The other half of the original credential-ID disclosure chain is also present. `dist/controllers/chatflows/index.js:186-196` handles `GET /api/v1/public-chatflows/:id` with:

```js
if (chatflow.isPublic)
    return res.status(http_status_codes_1.StatusCodes.OK).json({ ...chatflow, flowData: (0, sanitizeFlowData_1.sanitizeFlowDataForPublicEndpoint)(chatflow.flowData) });
```

The spread still exposes raw `textToSpeech` and `speechToText` columns, which are provider configs containing `credentialId`. Public chatflow URLs are exposed to embedded chat widgets, so a public chatflow ID can lead to its stored TTS credential ID and then to the unauthenticated generate endpoint.

A fresh npm install of `flowise@3.1.4` was started with a clean SQLite database under Node `v24.22.2` and `OPENAI_BASE_URL` pointed at a local mock provider so no external billing occurred. Authenticated setup created a victim OpenAI credential containing `sk-audit-victim-key-12345` and a public chatflow whose TTS and STT configs reference it. Unauthenticated requests then read the public chatflow, leaked the credential ID, submitted it to `/api/v1/text-to-speech/generate` without a `chatflowId`, and made the server send the decrypted victim key to the provider:

```console
$ FLOWISE_LIVE_DIR=/tmp/opencode/lane-ai-infra/runtime node audit/repro/flowise-tts-live-chain.mjs
flowiseVersion=3.1.4
nodeVersion=v24.22.2
credentialId=d6445dc2-d9e8-4808-af37-4fe6c78c74b8
chatflowId=ef400826-df77-4702-ab3b-3e8070212459
publicChatflowStatus=200
publicChatflowAuthHeaderSent=none
leakedTextToSpeechHasCredential=true
leakedSpeechToTextHasCredential=true
leakedMcpToken=0123456789abcdef0123456789abcdef
flowDataNodeCredentialStripped=true
ttsStatus=200
ttsContentType=text/event-stream
ttsAuthHeaderSent=none
ttsHasStart=true
ttsHasData=true
ttsHasEnd=true
mockProviderMethod=POST
mockProviderUrl=/v1/audio/speech
mockProviderAuthorization=Bearer sk-audit-victim-key-12345
mockProviderBody={"model":"gpt-4o-mini-tts","voice":"alloy","input":"hello from unauthenticated attacker","response_format":"mp3"}
```

The `flowDataNodeCredentialStripped=true` line confirms the existing sanitizer removes the node-level credential but leaves the top-level `textToSpeech`, `speechToText` and `mcpServerConfig` fields exposed. The mock provider received `Authorization: Bearer sk-audit-victim-key-12345`, proving the full unauth request → credential decrypt → provider call chain against a real Flowise server.

OSV returns zero advisories for `flowise@3.1.4` and `flowise-components@3.1.4`; `GHSA-5fw2-mwhh-9947` lists fixed `3.1.0` (published 2026-04-17, modified 2026-05-05). npm reports `flowise@3.1.4` as `latest` (modified 2026-07-29). Upstream `main` `packages/server/src/controllers/text-to-speech/index.ts:73-79` still contains the `Use TTS config from request body` branch.

CVSS 3.1 is **7.5** (`AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H`), matching the original advisory; **8.1** (`I:L` instead of `I:N`) if unauthorized provider-side TTS generation counts as low integrity impact. Preconditions: the server is reachable, the attacker knows a stored credential UUID (or a public chatflow UUID whose config exposes one), and the configured OpenAI or ElevenLabs credential is active. Impact is indirect API credit and quota abuse and unbounded TTS generation against the victim's provider account; raw API keys are not disclosed to the attacker by the generate endpoint and no host code execution was proven. The `mcpServerConfig.token` leak in the public chatflow response is a separate known issue (`CVE-2026-130796`) and is not needed for the TTS chain.

## The model

A whitelisted TTS endpoint must not select an arbitrary stored credential without authenticating the caller or binding the credential to a public chatflow. The invariant: the provider API is not called without authentication unless the endpoint uses a chatflow-scoped credential. Here the unauthenticated request path is modeled directly.

```ts
let serverStarted = false;
let routeWhitelisted = false;
let requestAuthenticated = false;
let credentialIdSelected = false;
let credentialDecrypted = false;
let providerCalled = false;

export function startServer(): void {
  if (serverStarted) return;
  serverStarted = true;
}

export function addWhitelistedTtsRoute(): void {
  if (!serverStarted || routeWhitelisted) return;
  routeWhitelisted = true;
}

export function sendBodyCredential(): void {
  if (!routeWhitelisted || credentialIdSelected) return;
  credentialIdSelected = true;
}

export function decryptStoredCredential(): void {
  if (!credentialIdSelected || credentialDecrypted) return;
  credentialDecrypted = true;
}

export function callProvider(): void {
  if (!credentialDecrypted || providerCalled) return;
  providerCalled = true;
}

export function providerCallRequiresAuth(): boolean {
  return !providerCalled || requestAuthenticated;
}
```

## What TLA-ts found

```text
Error: Invariant providerCallRequiresAuth is violated.

State 1: <Initial predicate>
/\ serverStarted = FALSE
/\ routeWhitelisted = FALSE
/\ requestAuthenticated = FALSE
/\ credentialIdSelected = FALSE
/\ credentialDecrypted = FALSE
/\ providerCalled = FALSE

State 2: <startServer()>
/\ serverStarted = TRUE
/\ routeWhitelisted = FALSE
/\ requestAuthenticated = FALSE
/\ credentialIdSelected = FALSE
/\ credentialDecrypted = FALSE
/\ providerCalled = FALSE

State 3: <addWhitelistedTtsRoute()>
/\ serverStarted = TRUE
/\ routeWhitelisted = TRUE
/\ requestAuthenticated = FALSE
/\ credentialIdSelected = FALSE
/\ credentialDecrypted = FALSE
/\ providerCalled = FALSE

State 4: <sendBodyCredential()>
/\ serverStarted = TRUE
/\ routeWhitelisted = TRUE
/\ requestAuthenticated = FALSE
/\ credentialIdSelected = TRUE
/\ credentialDecrypted = FALSE
/\ providerCalled = FALSE

State 5: <decryptStoredCredential()>
/\ serverStarted = TRUE
/\ routeWhitelisted = TRUE
/\ requestAuthenticated = FALSE
/\ credentialIdSelected = TRUE
/\ credentialDecrypted = TRUE
/\ providerCalled = FALSE

State 6: <callProvider()>
/\ serverStarted = TRUE
/\ routeWhitelisted = TRUE
/\ requestAuthenticated = FALSE
/\ credentialIdSelected = TRUE
/\ credentialDecrypted = TRUE
/\ providerCalled = TRUE
```

## The fix

Reject the no-`chatflowId` body branch and stop returning raw TTS/STT config columns from the public chatflow endpoint:

```diff
--- a/dist/controllers/text-to-speech/index.js
+++ b/dist/controllers/text-to-speech/index.js
@@ -49,10 +49,6 @@
         }
         else {
-            // Use TTS config from request body
-            provider = bodyProvider;
-            credentialId = bodyCredentialId;
-            voice = bodyVoice;
-            model = bodyModel;
+            throw new internalFlowiseError_1.InternalFlowiseError(http_status_codes_1.StatusCodes.BAD_REQUEST, `Error: textToSpeechController.generateTextToSpeech - chatflowId not provided!`);
         }
         if (!provider) {
             throw new internalFlowiseError_1.InternalFlowiseError(http_status_codes_1.StatusCodes.BAD_REQUEST, `Error: textToSpeechController.generateTextToSpeech - provider not provided!`);
--- a/dist/controllers/chatflows/index.js
+++ b/dist/controllers/chatflows/index.js
@@ -193,6 +193,9 @@
         if (!chatflow)
             return res.status(http_status_codes_1.StatusCodes.NOT_FOUND).json({ message: 'Chatflow not found' });
         if (chatflow.isPublic)
-            return res.status(http_status_codes_1.StatusCodes.OK).json({ ...chatflow, flowData: (0, sanitizeFlowData_1.sanitizeFlowDataForPublicEndpoint)(chatflow.flowData) });
+            return res.status(http_status_codes_1.StatusCodes.OK).json((() => {
+                const { textToSpeech, speechToText, ...publicChatflow } = chatflow;
+                return { ...publicChatflow, flowData: (0, sanitizeFlowData_1.sanitizeFlowDataForPublicEndpoint)(chatflow.flowData) };
+            })());
         if (!req.user)
             return res.status(http_status_codes_1.StatusCodes.UNAUTHORIZED).json({ message: "Unauthorized" /* GeneralErrorMessage.UNAUTHORIZED */ });
```
