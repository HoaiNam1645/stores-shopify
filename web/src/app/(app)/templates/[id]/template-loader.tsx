"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { TemplateEditor } from "@/components/template/template-editor";
import { api, ApiError } from "@/lib/api";
import type { TemplateDetail } from "@/lib/template-types";

export function TemplateLoader() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<{ template: TemplateDetail; kinds: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api<{ template: TemplateDetail }>(`/templates/${id}`), api<{ kinds: string[] }>("/templates/kinds")])
      .then(([t, k]) => setData({ template: t.template, kinds: k.kinds }))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được template"));
  }, [id]);

  if (error) {
    return (
      <div className="stack">
        <Link href="/templates" className="small" style={{ textDecoration: "none" }}>← Template</Link>
        <div role="alert" className="alert alert-danger">{error}</div>
      </div>
    );
  }
  if (!data) return <p className="muted">Đang tải…</p>;
  return <TemplateEditor key={data.template.id} initial={data.template} kinds={data.kinds} />;
}
