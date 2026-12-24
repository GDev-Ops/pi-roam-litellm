# LiteLLM

Private prototype for Pi Roam 1.10.0. Provides a native model provider, not a Pi CLI extension.

## Connect

1. Install this folder as a local plugin. Apply the plugin or restart Pi Roam if prompted.
2. Add **LiteLLM** under model providers in the intended workspace. Enter the trusted proxy root (HTTPS, or HTTP on loopback). A trailing /v1 is optional.
3. Open the provider's Settings, verify the displayed endpoint, enter a virtual key and select **Connecter et charger les modèles**. The key goes into Pi Secrets, not the creation input. Use a separate provider for another URL.
4. Choose a discovered model in a session. Refresh the list from Settings after gateway changes.

## Behavior and limits

- Uses /model/info first. Falls back to /v1/models on 401, 403, 404 or empty chat results. Fallback models use Chat Completions, default limits and zero estimated cost; this does not mean requests are free.
- Uses the gateway's reported catalog, not an independent authorization check. Restrict key permissions and catalog visibility at the proxy. Use only a trusted gateway. A shared provider makes its models usable by eligible agents in its scope.
- Discovery runs on the Pi server, inference on the worker. Both need network access; localhost can refer to different machines.
- A failed or empty refresh retains the previous catalog. No background polling. Refresh or replace the key manually. No budget or MCP integration yet.

## Development

Run npm run check and npm test with the matching Pi Roam SDK and pi-ai installed. Tests use loopback only, an isolated Pi server, its temporary vault and dummy keys. Transport tests inspect HTTP requests, not generated completions.

Discovery and fixtures adapted from [Artefactory/pi-litellm](https://github.com/artefactory/pi-litellm) at 443cc71 (MIT, see LICENSE).
