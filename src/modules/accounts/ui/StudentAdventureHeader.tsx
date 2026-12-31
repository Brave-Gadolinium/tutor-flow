import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { cloudApi } from "../api/client";
import { StudentAvatarArt, StudentPixelArt } from "./StudentPixelArt";
import { useStudentAppearance } from "./useStudentAppearance";

export function StudentAdventureHeader() {
  const [name, setName] = useState<string | null>(null);
  const [balance, setBalance] = useState<Awaited<ReturnType<typeof cloudApi.getMyRewards>>["balance"] | null>(null);
  const [streakDays, setStreakDays] = useState<number | null>(null);
  const equipped = useStudentAppearance();
  useEffect(() => {
    let active = true;
    const load = () => {
      void cloudApi.myLearning().then((result) => { if (active) setName(result.profile.name); }).catch(() => undefined);
      void cloudApi.getMyRewards().then((result) => { if (active) { setBalance(result.balance); setStreakDays(result.streakDays ?? 0); } }).catch(() => undefined);
    };
    load();
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("tf-student-data-changed", load);
    return () => { active = false; document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("tf-student-data-changed", load); };
  }, []);
  return <div className="tf-adventure-header">
    <Link className="tf-adventure-profile-link" to="/app/student?view=profile">
      <StudentAvatarArt equipped={equipped} />
      <strong className="tf-adventure-profile-name">{name ?? "Мой профиль"}</strong>
      {balance && <small className="tf-adventure-level">Ур. {balance.level}</small>}
    </Link>
    <div className="tf-adventure-header__stats" aria-label="Игровой прогресс">
      {balance ? <>
        <Link to="/app/student/rewards"><StudentPixelArt name="flame" /><strong>{streakDays ?? 0} дней</strong></Link>
        <Link to="/app/student/rewards"><StudentPixelArt name="star" /><strong>{balance.xp} XP</strong></Link>
        <Link to="/app/student/shop?view=inventory"><StudentPixelArt name="coin" /><strong>{balance.coins}</strong></Link>
      </> : <span role="status">Загружаем прогресс…</span>}
    </div>
  </div>;
}
