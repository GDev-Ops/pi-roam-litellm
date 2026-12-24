import { useEffect, useState, useRef } from "react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
  ErrorLine,
  type MakeProps,
  NeurologyIcon,
  RowList,
  RowSheet,
  ValueRow,
  thingPage,
  type ThingSettingsProps,
  useAction,
  useMakeState,
} from "@earendil-works/pi-roam/v1/web";
import {
  ModelsRefreshedRow,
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
  "modelDetails",
] as const;
type Login = NonNullable<
  ThingSettingsProps<typeof Gateway, typeof read>["held"]["can"]["login"]
>;
const usd = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "USD",
});
function AccountBudget({ login }: { login: Login }) {
  const { run, pending, error } = useAction(login);
  const [revision, retry] = useState(0);
  const [data, setData] = useState<{
    spend: number;
    max: number | null;
    at: number;
  } | null>(null);
  const [status, setStatus] = useState("");
  const current = useRef(login);
  useEffect(() => {
    current.current = login;
  }, [login]);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const reply = await run((ctx) => current.current.budget({}, ctx));
      if (stopped) return;
      if (reply.kind === "busy") {
        timer = setTimeout(refresh, 1000);
        return;
      }
      if (reply.kind === "failed") return;
      const value = reply.value;
      if (value.kind === "denied") {
        setStatus("Budget non accessible avec cette clé.");
        setData(null);
        return;
      }
      if (value.kind === "ok") {
        setData({ ...value, at: Date.now() });
        setStatus("");
      } else setStatus("Actualisation indisponible.");
      timer = setTimeout(refresh, 60000);
    }
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [revision, run]);
  const max = data?.max;
  return (
    <section style={{ display: "grid", gap: 6 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <strong>Budget utilisateur</strong>
        <button
          type="button"
          disabled={pending}
          onClick={() => retry((x) => x + 1)}
        >
          {pending ? "Chargement…" : "Actualiser"}
        </button>
      </div>
      {data && (
        <>
          <div>
            {usd.format(data.spend)}
            {max != null
              ? " / " + usd.format(max)
              : " dépensés · plafond non communiqué"}
          </div>
          {max != null && max > 0 && (
            <progress
              aria-label="Budget consommé"
              style={{ width: "100%" }}
              value={Math.min(max, Math.max(0, data.spend))}
              max={max}
            />
          )}
          <small>
            {max != null
              ? (max >= data.spend ? "Disponible : " : "Dépassement : ") +
                usd.format(Math.abs(max - data.spend)) +
                " · "
              : ""}
            Relevé à {new Date(data.at).toLocaleTimeString()}
          </small>
        </>
      )}
      {status && <small>{status}</small>}
      <ErrorLine text={error} />
    </section>
  );
}
type SettingsData = ThingSettingsProps<
  typeof Gateway,
  typeof read
>["held"]["data"];
type CatalogProps = {
  models: SettingsData["models"]["rows"];
  details: SettingsData["modelDetails"];
};
const tokenCount = new Intl.NumberFormat("fr-FR");
const rate = new Intl.NumberFormat("fr-FR", { maximumSignificantDigits: 6 });
function CatalogRow(props: CatalogProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ValueRow
        label="Modèles"
        value={String(props.models.length)}
        onChoose={() => setOpen(true)}
      />
      {open && (
        <RowSheet
          title="Modèles"
          line="LiteLLM"
          Icon={NeurologyIcon}
          onClose={() => setOpen(false)}
        >
          {() => <ModelList {...props} />}
        </RowSheet>
      )}
    </>
  );
}
function ModelList({ models, details }: CatalogProps) {
  const [query, setQuery] = useState("");
  const byId = new Map(details.map((d) => [d.id, d]));
  const words = query.toLowerCase().trim().split(/\s+/);
  const visible = models.filter((m) =>
    words.every((w) => m.name.toLowerCase().includes(w)),
  );
  return (
    <div style={{ minWidth: 0 }}>
      {models.length > 0 && (
        <input
          type="search"
          aria-label="Rechercher un modèle"
          placeholder="Rechercher un modèle…"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          style={{
            boxSizing: "border-box",
            width: "100%",
            padding: "8px 10px",
            color: "inherit",
            background: "transparent",
            border:
              "1px solid color-mix(in srgb, currentColor 20%, transparent)",
            borderRadius: 8,
            marginBottom: 8,
          }}
        />
      )}
      {visible.length === 0 && (
        <p role="status">
          {models.length ? "Aucun modèle trouvé." : "Aucun modèle disponible."}
        </p>
      )}
      {visible.map(({ model, name, contextWindow, reasoning, cost }) => {
        const d = byId.get(model);
        const levels = d?.efforts.map((level) =>
          level === "none" ? "off" : level,
        );
        return (
          <details
            key={model}
            style={{
              borderBottom:
                "1px solid color-mix(in srgb, currentColor 12%, transparent)",
              overflowWrap: "anywhere",
            }}
          >
            <summary
              style={{
                cursor: "pointer",
                paddingBlock: 12,
                fontWeight: 500,
                display: "list-item",
              }}
            >
              {name}
            </summary>
            <dl
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.25fr)",
                gap: "8px 12px",
                margin: "0 0 16px",
                fontSize: "0.92em",
              }}
            >
              <dt>Raisonnement</dt>
              <dd style={{ margin: 0 }}>
                {levels?.length
                  ? levels.join(" · ")
                  : reasoning
                    ? "Oui · niveaux non précisés"
                    : "Non"}
              </dd>
              <dt>Contexte</dt>
              <dd style={{ margin: 0 }}>
                {tokenCount.format(contextWindow)} tokens
              </dd>
              {d && (
                <>
                  <dt>Sortie maximale</dt>
                  <dd style={{ margin: 0 }}>
                    {tokenCount.format(d.maxTokens)} tokens
                  </dd>
                  <dt>Entrées</dt>
                  <dd style={{ margin: 0 }}>
                    {d.vision ? "Texte et images" : "Texte"}
                  </dd>
                  <dt>API</dt>
                  <dd style={{ margin: 0 }}>{d.api}</dd>
                </>
              )}
              <dt>Tarifs (USD / 1 M tokens)</dt>
              <dd style={{ margin: 0 }}>
                {!cost.input && !cost.output ? (
                  "Non renseignés ou nuls"
                ) : (
                  <>
                    Entrée : {rate.format(cost.input)}
                    <br />
                    Sortie : {rate.format(cost.output)}
                  </>
                )}
              </dd>
              {(cost.cacheRead > 0 || cost.cacheWrite > 0) && (
                <>
                  <dt>Cache (USD / 1 M tokens)</dt>
                  <dd style={{ margin: 0 }}>
                    Lecture : {rate.format(cost.cacheRead)}
                    <br />
                    Écriture : {rate.format(cost.cacheWrite)}
                  </dd>
                </>
              )}
            </dl>
          </details>
        );
      })}
    </div>
  );
}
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
      {!readOnly && login && info.status === "signedIn" && (
        <AccountBudget
          key={
            thing +
            ":" +
            (modelsRefreshedAt.kind === "refreshed" ? modelsRefreshedAt.at : 0)
          }
          login={login}
        />
      )}
      <RowList>
        <CatalogRow models={models.rows} details={held.data.modelDetails} />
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
