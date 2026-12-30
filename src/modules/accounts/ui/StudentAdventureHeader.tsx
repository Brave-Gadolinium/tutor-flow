import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { cloudApi } from "../api/client";
import { StudentAvatarArt } from "./StudentPixelArt";
import { useStudentAppearance } from "./useStudentAppearance";

export function StudentAdventureHeader() {
  const [name, setName] = useState<string | null>(null);
  const [balance, setBalance] = useState<Awaited<ReturnType<typeof cloudApi.getMyRewards>>["balance"] | null>(null);
  const equipped = useStudentAppearance();
  useEffect(() => {
    let active = true;
    const load = () => {
      void cloudApi.myLearning().then((result) => { if (active) setName(result.profile.name); }).catch(() => undefined);
      void cloudApi.getMyRewards().then((result) => { if (active) setBalance(result.balance); }).catch(() => undefined);
    };
    load();
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("tf-student-data-changed", load);
    return () => { active = false; document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("tf-student-data-changed", load); };
  }, []);
  return <div className="tf-adventure-header">
    <Link className="tf-adventure-profile-link" to="/app/student?view=profile"><StudentAvatarArt equipped={equipped} /><span>{name ?? "Мой профиль"}{balance && <small>Ур. {balance.level}</small>}</span></Link>
    <div className="tf-adventure-header__stats" aria-label="Игровой прогресс">
      {balance ? <><Link to="/app/student/rewards"><strong>{balance.xp} XP</strong><small>Опыт</small></Link><Link to="/app/student/shop?view=inventory"><strong>{balance.coins}</strong><small>Монеты</small></Link></> : <span role="status">Загружаем прогресс…</span>}
    </div>
  </div>;
}
