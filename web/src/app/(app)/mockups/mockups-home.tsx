"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { RendersView } from "./renders-view";
import { ScenesView } from "./scenes-view";
import { Studio } from "./studio";

const TABS = [
  { id: "studio", label: "Tạo mockup" },
  { id: "scenes", label: "Cảnh mockup" },
  { id: "renders", label: "Đã tạo" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export function MockupsHome() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params.get("tab");
  const tab: Tab = TABS.some((t) => t.id === raw) ? (raw as Tab) : "studio";

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head">
        <div>
          <h1>Mockup</h1>
          <p className="sub">Ghép thiết kế lịch vào ảnh mockup theo toạ độ: đúng phối cảnh, giữ bóng đổ của giấy, chữ và số không bị méo.</p>
        </div>
      </div>
      <div className="tabs" role="tablist" aria-label="Mockup">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" className="tab" aria-selected={tab === t.id} onClick={() => router.replace(`${pathname}?tab=${t.id}`, { scroll: false })}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "studio" ? <Studio /> : tab === "scenes" ? <ScenesView /> : <RendersView />}
    </div>
  );
}
