import { useState } from "react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
  ErrorLine,
  type MakeProps,
  NeurologyIcon,
  RowList,
  thingPage,
  type ThingSettingsProps,
  useAction,
  useMakeState,
} from "@earendil-works/pi-roam/v1/web";
import {
  ModelsRefreshedRow,
  ModelsRow,
  PromptCacheSettings,
} from "@earendil-works/pi-roam/v1/web/providers";
import { Gateway, messages } from "./contract.ts";
import { normalizeBaseUrl } from "./src/discover.ts";

function Make({ onState, blocked }: MakeProps<{ url: string }>) {
  const [url, set] = useState("");
  useMakeState(onState, () => {
    try {
      return {
        kind: "ready",
        name: "LiteLLM · " + new URL(url).hostname,
        input: { url: normalizeBaseUrl(url) },
      };
    } catch {
      return {
        kind: "missing",
        line: "URL HTTPS du proxy LiteLLM requise (HTTP accepté en local).",
      };
    }
  }, [url]);
  return (
    <label>
      URL du gateway LiteLLM
      <input
        style={{ display: "block", width: "100%" }}
        type="url"
        disabled={blocked}
        placeholder="https://litellm.example.com"
        value={url}
        onChange={(e) => set(e.target.value)}
      />
      Après création, ouvre les réglages du fournisseur pour saisir la clé API.
    </label>
  );
}
const read = [
  "info",
  "models",
  "modelsRefreshedAt",
  "promptCache",
  "endpoint",
] as const;
function Settings({
  thing,
  held,
  readOnly,
}: ThingSettingsProps<typeof Gateway, typeof read>) {
  const [key, set] = useState("");
  const login = held.can.login;
  const action = useAction(login);
  const manage = readOnly ? undefined : held.can.manage;
  const refresh = useAction(manage);
  const { endpoint, models, modelsRefreshedAt, promptCache, info } = held.data;
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <strong style={{ overflowWrap: "anywhere" }}>{endpoint}</strong>
      {!readOnly && login && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const value = key;
            set("");
            void action.run((ctx) => login.connect({ key: value }, ctx));
          }}
        >
          <label>
            Clé API LiteLLM
            <input
              style={{ display: "block", width: "100%", marginBlock: 8 }}
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <button disabled={!key.trim() || action.pending || refresh.pending}>
            {action.pending
              ? "Connexion…"
              : info.status === "signedIn"
                ? "Remplacer la clé"
                : "Connecter et charger les modèles"}
          </button>
        </form>
      )}
      <ErrorLine text={action.error} />
      <RowList>
        <ModelsRow models={models.rows} providerName="LiteLLM" />
        <ModelsRefreshedRow
          refreshedAt={modelsRefreshedAt}
          refresh={
            manage
              ? {
                  run: () =>
                    void refresh.run((ctx) => manage.refreshModels({}, ctx)),
                  pending: refresh.pending,
                }
              : undefined
          }
        />
      </RowList>
      <ErrorLine text={refresh.error} />
      <PromptCacheSettings
        provider={thing}
        promptCache={promptCache}
        set={manage?.setPromptCache}
      />
    </div>
  );
}
export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  thingPage(self, Gateway, {
    title: messages.message("title"),
    icon: NeurologyIcon,
    views: [],
    configuration: true,
    make: { component: Make },
    settings: { component: Settings, read },
  });
});
