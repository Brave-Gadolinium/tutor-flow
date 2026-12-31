import { StudentPixelArt } from "./StudentPixelArt";

type Scene = "quest" | "treasure" | "hero";

export function AdventurePageHead({ eyebrow, title, lead, scene, className = "" }: { eyebrow: string; title: string; lead: string; scene?: Scene; className?: string }) {
  return <div className={`tf-page-head tf-adventure-page-head ${className}`}>
    <div className="tf-adventure-page-head__copy"><p className="tf-page-eyebrow">{eyebrow}</p><h1 className="tf-page-title">{title}</h1><p className="tf-page-lead">{lead}</p></div>
    {scene && <div className={`tf-adventure-page-head__scene is-${scene}`} aria-hidden="true"><span className="tf-adventure-page-head__island" /><StudentPixelArt name={scene === "hero" ? "hero" : scene === "treasure" ? "chest" : "fox"} /><i /><i /></div>}
  </div>;
}
