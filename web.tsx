type ConversationKey = NonNullable<
  ComposerButtonProps["where"]["conversation"]
>;
import { useEffect, useState, useRef } from "react";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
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
  ThingPlace,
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
import { effective } from "./src/preferences.ts";
import { Gateway, messages, type Preference } from "./contract.ts";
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
  return provider ? (
    <ProviderBudget
      key={provider}
      provider={provider}
      session={session}
      conversation={conversation}
    />
  ) : null;
}
function ProviderBudget({
  provider,
  session,
  conversation,
}: {
  provider: ProviderId;
  session: SessionId;
  conversation: ConversationKey;
}) {
  const home = useHeld(ThingPlace, { thing: provider }, ["workspace"]);
  const workspace =
    home.kind === "ready" && home.held.data.workspace !== ""
      ? home.held.data.workspace
      : session;
  const place = useLocate({ kind: "thing", workspace, thing: provider });
  const row = locatedThing(place);
  const gateway = useThing(
    Gateway,
    workspace,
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
  login?: Login;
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
        value={
          props.details.some((d) => d.preference?.hidden)
            ? props.details.filter((d) => !d.preference?.hidden).length +
              " / " +
              props.details.length
            : String(props.details.length)
        }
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
type Detail = CatalogProps["details"][number];
function Customize({ item, login }: { item: Detail; login: Login }) {
  const { raw, preference: p } = item;
  const { run, error, pending } = useAction(login);
  const [message, setMessage] = useState("");
  const fields = [
    ["contextWindow", "Contexte", raw.contextWindow],
    ["maxTokens", "Sortie maximale", raw.maxTokens],
    ["input", "Entrée · USD / 1 M", raw.cost.input],
    ["output", "Sortie · USD / 1 M", raw.cost.output],
  ] as const;
  async function save(next: Preference) {
    setMessage("");
    const reply = await run((ctx) => login.customize(next, ctx));
    if (reply.kind === "done") setMessage("Enregistré");
  }
  return (
    <div style={{ marginBottom: 14 }}>
      <label>
        <input
          type="checkbox"
          checked={!p?.hidden}
          disabled={pending}
          onChange={(event) => {
            const hidden = !event.currentTarget.checked;
            void run((ctx) => login.visibility({ ids: [raw.id], hidden }, ctx));
          }}
        />{" "}
        Disponible dans le sélecteur
      </label>
      <details>
        <summary style={{ cursor: "pointer", paddingBlock: 8 }}>
          Personnaliser
          {p && Object.keys(p).some((k) => k !== "id" && k !== "hidden")
            ? " · modifié"
            : ""}
        </summary>
        <form
          key={JSON.stringify(p)}
          style={{ display: "grid", gap: 8 }}
          onChange={() => setMessage("")}
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const next: Preference = {
              id: raw.id,
              ...(p?.hidden ? { hidden: true } : {}),
            };
            const alias = String(form.get("alias") ?? "").trim();
            if (alias) next.alias = alias;
            for (const [key] of fields) {
              const value = form.get(key);
              if (value) next[key] = Number(value);
            }
            for (const key of ["vision", "reasoning"] as const) {
              const value = form.get(key);
              if (value) next[key] = value === "yes";
            }
            if (
              next.maxTokens !== undefined &&
              next.maxTokens > (next.contextWindow ?? raw.contextWindow)
            ) {
              setMessage("La sortie dépasse la fenêtre de contexte.");
              return;
            }
            void save(next);
          }}
        >
          <small>
            Les valeurs du proxy sont indiquées ci-dessous. Laisser vide pour
            les suivre à chaque synchronisation.
          </small>
          <label>
            Nom affiché
            <input
              style={{ width: "100%", boxSizing: "border-box" }}
              name="alias"
              maxLength={120}
              defaultValue={p?.alias}
              placeholder={raw.id}
            />
          </label>
          {fields.map(([key, label, original]) => {
            const cost = key === "input" || key === "output";
            return (
              <label
                key={key}
                style={{
                  display: "grid",
                  gridTemplateColumns: "1.5fr 1fr",
                  gap: 8,
                }}
              >
                <span>
                  {label} <small>({original})</small>
                </span>
                <input
                  style={{ minWidth: 0 }}
                  name={key}
                  type="number"
                  step={cost ? "any" : 1}
                  min={cost ? 0 : 1}
                  max={cost ? 1000000 : 1000000000}
                  defaultValue={p?.[key]}
                  placeholder={String(original)}
                />
              </label>
            );
          })}
          {(["vision", "reasoning"] as const).map((key) => (
            <label key={key}>
              {key === "vision" ? "Vision" : "Raisonnement"}{" "}
              <select
                name={key}
                defaultValue={
                  p?.[key] === undefined ? "" : p[key] ? "yes" : "no"
                }
              >
                <option value="">Proxy ({raw[key] ? "oui" : "non"})</option>
                <option value="yes">Oui</option>
                <option value="no">Non</option>
              </select>
            </label>
          ))}
          <div>
            <button disabled={pending}>Enregistrer</button>{" "}
            <button
              type="button"
              disabled={pending}
              onClick={(e) => {
                e.currentTarget.form?.reset();
                void save({
                  id: raw.id,
                  ...(p?.hidden ? { hidden: true } : {}),
                });
              }}
            >
              Valeurs du proxy
            </button>
          </div>
          <small role="status">{message}</small>
        </form>
      </details>
      <ErrorLine text={error} />
    </div>
  );
}
function ModelList({ details, login }: CatalogProps) {
  const [query, setQuery] = useState("");
  const [vendor, setVendor] = useState("");
  const [scope, setScope] = useState("all");
  const [regex, setRegex] = useState(false);
  const action = useAction(login);
  const vendors = [
    ...new Set(details.map((d) => d.raw.vendor ?? "Non renseigné")),
  ].sort();
  const words = query.toLowerCase().trim().split(/\s+/);
  let pattern: RegExp | undefined,
    invalid = false;
  if (regex) {
    try {
      if (/[(){}]/.test(query) || query.split(/[+*?]/).length > 3)
        invalid = true;
      else pattern = new RegExp(query, "i");
    } catch {
      invalid = true;
    }
  }
  const visible = details.filter(({ raw, preference: p }) => {
    if (invalid || (vendor && (raw.vendor ?? "Non renseigné") !== vendor))
      return false;
    if (scope !== "all" && Boolean(p?.hidden) !== (scope === "hidden"))
      return false;
    const labels = [raw.id, p?.alias ?? ""];
    return pattern
      ? labels.some((x) => pattern!.test(x))
      : words.every((w) => labels.join(" ").toLowerCase().includes(w));
  });
  return (
    <div style={{ minWidth: 0 }}>
      {details.length > 0 && (
        <input
          type="search"
          maxLength={100}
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
      <div
        style={{
          display: "flex",
          gap: 6,
          flexWrap: "wrap",
          alignItems: "center",
          marginBottom: 8,
        }}
      >
        <select
          aria-label="Fournisseur"
          value={vendor}
          onChange={(e) => setVendor(e.target.value)}
        >
          <option value="">Tous les fournisseurs</option>
          {vendors.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <select
          aria-label="Visibilité"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
        >
          <option value="all">Tous</option>
          <option value="visible">Visibles</option>
          <option value="hidden">Masqués</option>
        </select>
        <label>
          <input
            type="checkbox"
            checked={regex}
            onChange={(e) => setRegex(e.target.checked)}
          />{" "}
          Regex
        </label>
      </div>
      {invalid && (
        <small>
          Expression non valide. Utiliser une regex simple, sans groupes ni
          accolades et avec deux quantificateurs maximum.
        </small>
      )}
      {login && visible.length > 0 && (
        <>
          <small>
            Les changements concernent toutes les sessions de ce fournisseur.
            Masquer un modèle peut interrompre son utilisation.
          </small>
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              marginBlock: 8,
            }}
          >
            {[false, true].map((hidden) => {
              const ids = visible
                .filter((d) => Boolean(d.preference?.hidden) !== hidden)
                .map((d) => d.raw.id);
              return (
                <button
                  key={String(hidden)}
                  disabled={action.pending || !ids.length}
                  onClick={() => {
                    if (
                      ids.length > 1 &&
                      !window.confirm(
                        (hidden ? "Masquer " : "Afficher ") +
                          ids.length +
                          " modèles pour toutes les sessions ?",
                      )
                    )
                      return;
                    void action.run((ctx) =>
                      login.visibility({ ids, hidden }, ctx),
                    );
                  }}
                >
                  {hidden ? "Masquer" : "Afficher"} ({ids.length})
                </button>
              );
            })}
          </div>
          <ErrorLine text={action.error} />
        </>
      )}
      {visible.length === 0 && !invalid && (
        <p role="status">
          {details.length ? "Aucun modèle trouvé." : "Aucun modèle disponible."}
        </p>
      )}
      {visible.map((item) => {
        const { raw, preference } = item;
        const d = effective(raw, preference);
        const { id: model, name, contextWindow, reasoning, cost } = d;
        const levels = reasoning
          ? d.efforts?.map((level) => (level === "none" ? "off" : level))
          : undefined;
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
              {preference?.hidden ? " · Masqué" : ""}
            </summary>
            {name !== model && <small>ID : {model}</small>}
            {login && <Customize item={item} login={login} />}
            <dl
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.25fr)",
                gap: "8px 12px",
                margin: "0 0 16px",
                fontSize: "0.92em",
              }}
            >
              {d.vendor && (
                <>
                  <dt>Fournisseur</dt>
                  <dd style={{ margin: 0 }}>{d.vendor}</dd>
                </>
              )}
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
  const { endpoint, modelsRefreshedAt, promptCache, info } = held.data;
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
        <CatalogRow
          login={readOnly ? undefined : login}
          details={held.data.modelDetails}
        />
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
