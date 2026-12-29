import { useState } from "react";
import { COLORS, SHAPE_IDS } from "../../kit/arms";
import { CrestWall } from "../../kit/hero";
import { useText } from "../../kit/i18n";
import { Button, Crest, Empty } from "../../kit/kit";
import type { Arms, ColorId, HouseCard, Name, ShapeId, Team } from "../../model/types";

const COLOR_NAMES: Record<ColorId, Name> = {
  violet: { en: "Violet", ar: "بنفسجي" },
  magenta: { en: "Magenta", ar: "وردي داكن" },
  green: { en: "Green", ar: "أخضر" },
  amber: { en: "Amber", ar: "كهرماني" },
  blue: { en: "Blue", ar: "أزرق" },
  crimson: { en: "Crimson", ar: "قرمزي" },
  plum: { en: "Plum", ar: "برقوقي" },
  graphite: { en: "Graphite", ar: "رمادي داكن" },
};
const SHAPE_NAMES: Record<ShapeId, Name> = {
  chevron: { en: "Chevron", ar: "سهم" },
  bend: { en: "Diagonal", ar: "قُطري" },
  pale: { en: "Upright", ar: "عمودي" },
  fess: { en: "Level", ar: "أفقي" },
  lozenge: { en: "Diamond", ar: "معيّن" },
  saltire: { en: "Saltire", ar: "علامة إكس" },
  cross: { en: "Cross", ar: "تقاطع" },
  chief: { en: "Top band", ar: "شريط علوي" },
  pile: { en: "Wedge", ar: "وتد" },
  roundel: { en: "Disc", ar: "قرص" },
};

export function CrestsView({
  teams,
  houses,
  onSave,
  saving,
  failure,
}: {
  teams: Team[];
  houses: HouseCard[];
  onSave: (teamId: string, arms: Arms) => void;
  saving: boolean;
  failure: string | null;
}) {
  const { t, l, count } = useText();
  const [picked, setPicked] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Arms>>({});
  const team = teams.find((one) => one.id === picked) ?? teams[0];
  if (!team)
    return (
      <Empty art="banners" title={t("There are no teams yet", "لا توجد فرق بعد")}>
        {t(
          "Create a team first. It gets a colour and a shape by itself.",
          "أنشئ فريقًا أولًا، وسيحصل على لون وشكل تلقائيًا.",
        )}
      </Empty>
    );
  const draft = drafts[team.id] ?? team.arms;
  const choose = (next: Partial<Arms>) =>
    setDrafts((all) => ({ ...all, [team.id]: { ...draft, ...next } }));
  const preview = teams.map((one) => (one.id === team.id ? { ...one, arms: draft } : one));
  const worn = (one: Team) => preview.find((other) => other.id === one.id) ?? one;
  const clash = teams.find(
    (one) => one.id !== team.id && one.arms.color === draft.color && one.arms.shape === draft.shape,
  );
  const sameShape = teams.find((one) => one.id !== team.id && one.arms.shape === draft.shape);
  const inside = houses.filter((one) => one.teams.some((other) => other.id === team.id));
  const only = (arms: Arms) => ({ everyone: false, teams: [{ ...team, arms }] });
  return (
    <>
      <CrestWall
        label={t("Teams", "الفرق")}
        value={team.id}
        onChange={setPicked}
        items={preview.map((one) => ({
          value: one.id,
          house: { everyone: false, teams: [one] },
          name: one.name,
          sub: count(
            one.member_count,
            ["member", "members"],
            ["عضو واحد", "عضوان", "أعضاء", "عضوًا"],
          ),
        }))}
      />
      <div className="narrow">
        <article className="pane arms">
          <div className="arms-now">
            <Crest house={only(draft)} size={120} rim="transparent" />
            <div>
              <h2 dir="auto">{team.name}</h2>
              {inside.length > 0 && (
                <>
                  <p>{t("In these houses:", "في هذه الدور:")}</p>
                  <div className="arms-houses">
                    {inside.map((one) => (
                      <span key={one.id}>
                        <Crest
                          house={{ everyone: one.everyone, teams: one.teams.map(worn) }}
                          size={48}
                          rim="transparent"
                        />
                        <small>{l(one.name)}</small>
                      </span>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
          <fieldset>
            <legend>{t("Colour", "اللون")}</legend>
            <div className="swatches">
              {COLORS.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={draft.color === id}
                  onClick={() => choose({ color: id })}
                >
                  <i style={{ background: `var(--arms-${id})` }} />
                  {l(COLOR_NAMES[id])}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>{t("Shape", "الشكل")}</legend>
            <div className="shapes">
              {SHAPE_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={draft.shape === id}
                  onClick={() => choose({ shape: id })}
                >
                  <Crest house={only({ ...draft, shape: id })} size={44} rim="transparent" />
                  {l(SHAPE_NAMES[id])}
                </button>
              ))}
            </div>
          </fieldset>
          <footer className="pane-foot">
            {clash ? (
              <p className="ink-bad" role="alert">
                {t(
                  `${clash.name} already has this crest. Change the colour or the shape.`,
                  `فريق ${clash.name} يستخدم هذه الشارة. غيّر اللون أو الشكل.`,
                )}
              </p>
            ) : failure ? (
              <p className="ink-bad" role="alert">
                {failure}
              </p>
            ) : (
              sameShape && (
                <p className="ink-warn">
                  {t(
                    `${sameShape.name} has the same shape. People who do not see colour well may confuse the two.`,
                    `لفريق ${sameShape.name} الشكل نفسه. قد يختلط الفريقان على من لا يميّز الألوان جيدًا.`,
                  )}
                </p>
              )
            )}
            <Button
              kind="solid"
              aria-busy={saving}
              onClick={() => {
                if (!clash) onSave(team.id, draft);
              }}
            >
              {saving ? t("Saving", "جارٍ الحفظ") : t("Save crest", "احفظ الشارة")}
            </Button>
            <Button
              kind="quiet"
              onClick={() => setDrafts(({ [team.id]: _dropped, ...rest }) => rest)}
            >
              {t("Undo", "تراجع")}
            </Button>
          </footer>
        </article>
      </div>
    </>
  );
}
