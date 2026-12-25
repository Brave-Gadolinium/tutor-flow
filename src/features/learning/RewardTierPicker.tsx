import type { RewardTier, RewardTierConfig } from "../../entities/learning/model";

export const REWARD_TIER_LABELS: Record<RewardTier, string> = {
  low: "Меньше",
  standard: "Достаточно",
  high: "Больше",
};

export const REWARD_TIER_HINTS: Record<RewardTier, string> = {
  low: "Минимальный поддерживающий шаг",
  standard: "Ожидаемый уровень за старание",
  high: "Заметный прогресс или сложная работа",
};

export const REWARD_TIERS: RewardTier[] = ["low", "standard", "high"];

export function formatTierCoins(tier: RewardTier, coins: RewardTierConfig) {
  return `${coins[tier]} монет`;
}

export function RewardTierPicker({
  name,
  label,
  coins,
  xp,
  value,
  onChange,
  disabled = false,
  hint,
}: {
  name: string;
  label: string;
  coins: RewardTierConfig;
  xp?: RewardTierConfig;
  value: RewardTier | null;
  onChange: (tier: RewardTier) => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <fieldset className="tier-picker" disabled={disabled}>
      <legend className="tier-picker-legend">{label}</legend>
      {hint ? <p className="section-copy" style={{ margin: "0 0 8px" }}>{hint}</p> : null}
      <div className="tier-picker-grid">
        {REWARD_TIERS.map((tier) => {
          const id = `${name}-${tier}`;
          const checked = value === tier;
          return (
            <label
              key={tier}
              htmlFor={id}
              className={`tier-option${checked ? " selected" : ""}`}
              data-tier={tier}
            >
              <input
                id={id}
                type="radio"
                name={name}
                value={tier}
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(tier)}
              />
              <span className="tier-option-body">
                <strong>{REWARD_TIER_LABELS[tier]}</strong>
                <span className="tier-option-coins">+{coins[tier]} монет</span>
                {xp ? <span className="tier-option-xp">+{xp[tier]} XP</span> : null}
                <span className="tier-option-hint">{REWARD_TIER_HINTS[tier]}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
