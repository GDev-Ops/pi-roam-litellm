type ConversationKey = NonNullable<
  ComposerButtonProps["where"]["conversation"]
>;
import { useEffect, useState, useRef } from "react";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import {
  composerPart,
  type ComposerButtonProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { litellm } from "./plugin.ts";
import type { Interval } from "./src/schedule.ts";
import {
  defineFacet,
  Translations,
  idOf,
  type SessionId,
} from "@earendil-works/pi-roam/v1";
import {
  ErrorLine,
  useLocate,
  locatedThing,
  useThing,
  useHeld,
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
  "interval",
  "changes",
  "syncFailed",
] as const;
type Login = NonNullable<
  ThingSettingsProps<typeof Gateway, typeof read>["held"]["can"]["login"]
>;
const usd = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "USD",
});
function BudgetFooter({
  where: { session, conversation },
}: ComposerButtonProps) {
  return session && conversation !== undefined ? (
    <ForConversation session={session} conversation={conversation} />
  ) : null;
}
function ForConversation({
  session,
  conversation,
}: {
  session: SessionId;
  conversation: ConversationKey;
}) {
  const choice = useHeld(ConversationChoice, { session, conversation }, [
    "model",
  ]);
  const provider =
    choice.kind === "ready" ? choice.held.data.model?.provider : undefined;
  const place = useLocate(
    provider
      ? { kind: "thing", workspace: session, thing: provider }
      : undefined,
  );
  const row = locatedThing(place);
  const gateway = useThing(
    Gateway,
    session,
    row?.kind === Gateway.name ? idOf(Gateway, row) : undefined,
    ["info", "modelsRefreshedAt"],
  );
  if (
    gateway.kind !== "ready" ||
    !gateway.held.can.login ||
    gateway.held.data.info.status !== "signedIn"
  )
    return null;
  const at = gateway.held.data.modelsRefreshedAt;
  return (
    <LiveBudget
      key={provider + ":" + (at.kind === "refreshed" ? at.at : 0)}
      login={gateway.held.can.login}
      session={session}
      conversation={conversation}
    />
  );
}
function LiveBudget({
  login,
  session,
  conversation,
}: {
  login: Login;
  session: SessionId;
  conversation: ConversationKey;
}) {
  const agent = useSessionAgent(session, ["conversations"]);
  const busy =
    agent.kind === "ready" &&
    agent.held.data.conversations.rows.some(
      (r) => r.conversation === conversation && r.run.kind === "busy",
    );
  return <AccountBudget login={login} compact busy={busy} />;
}
function AccountBudget({
  login,
  compact = false,
  busy = false,
}: {
  login: Login;
  compact?: boolean;
  busy?: boolean;
}) {
  const { run, pending, error } = useAction(login);
  const [revision, retry] = useState(0);
  const [data, setData] = useState<{
    spend: number;
    max: number | null;
    at: number;
    resetAt?: number;
  } | null>(null);
  const [status, setStatus] = useState("");
  const lastBusy = useRef(false);
  useEffect(() => {
    const finished = lastBusy.current && !busy;
    lastBusy.current = busy;
    if (!finished || !data) return;
    const timer = setTimeout(() => retry((x) => x + 1), 15000);
    return () => clearTimeout(timer);
  }, [busy]);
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
  const percent = data && max && max > 0 ? (100 * data.spend) / max : 0;
  const warning = percent >= 95 ? "Critique" : percent >= 80 ? "Attention" : "";
  const reset = data?.resetAt
    ? "Réinitialisation : " + new Date(data.resetAt).toLocaleString("fr-FR")
    : "";
  if (compact) {
    if (!data) return null;
    const text =
      usd.format(data.spend) + (max != null ? " / " + usd.format(max) : "");
    const title = [
      "Budget utilisateur LiteLLM",
      text,
      warning,
      reset,
      status,
      error,
      "Cliquer pour actualiser",
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <button
        type="button"
        disabled={pending}
        title={title}
        aria-label={title}
        style={{
          whiteSpace: "nowrap",
          border: 0,
          background: "transparent",
          fontSize: 12,
          cursor: "pointer",
          color:
            percent >= 95 ? "#e45353" : percent >= 80 ? "#c68714" : "inherit",
        }}
        onClick={() => retry((x) => x + 1)}
      >
        {warning ? "⚠ " : ""}
        {status || error ? "≈ " : ""}
        {text}
      </button>
    );
  }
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
          {warning && (
            <strong>
              {warning} · {Math.floor(percent)} % consommés
            </strong>
          )}
          {reset && <small>{reset}</small>}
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
      <label>
        Synchronisation du catalogue{" "}
        <select
          value={held.data.interval}
          disabled={!login || readOnly || action.pending}
          onChange={(event) => {
            const interval = event.currentTarget.value as Interval;
            if (login)
              void action.run((ctx) => login.setInterval({ interval }, ctx));
          }}
        >
          <option value="manual">Manuelle</option>
          <option value="15m">Toutes les 15 min</option>
          <option value="1h">Toutes les heures</option>
          <option value="6h">Toutes les 6 heures</option>
          <option value="24h">Toutes les 24 heures</option>
        </select>
      </label>
      {held.data.syncFailed && (
        <small>
          Échec de la synchronisation automatique. Dernier catalogue conservé.
        </small>
      )}
      {(held.data.changes.added.length > 0 ||
        held.data.changes.removed.length > 0) && (
        <details>
          <summary>
            Dernière synchronisation : +{held.data.changes.added.length} / −
            {held.data.changes.removed.length}
          </summary>
          {held.data.changes.added.map((id) => (
            <div key={id}>+ {id}</div>
          ))}
          {held.data.changes.removed.map((id) => (
            <div key={id}>− {id}</div>
          ))}
        </details>
      )}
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
  composerPart(self, {
    slot: "footer",
    part: litellm.id("budget"),
    component: BudgetFooter,
  });
  thingPage(self, Gateway, {
    title: messages.message("title"),
    icon: NeurologyIcon,
    views: [],
    configuration: true,
    make: { component: Make },
    settings: { component: Settings, read },
  });
});
