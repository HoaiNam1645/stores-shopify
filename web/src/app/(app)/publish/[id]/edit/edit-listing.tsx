"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import type { ListingView } from "@/lib/listing-types";
import { PublishForm } from "../../publish-form";

export function EditListing() {
  const { id } = useParams<{ id: string }>();
  const [listing, setListing] = useState<ListingView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ listing: ListingView }>(`/listings/${id}`)
      .then((r) => setListing(r.listing))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được sản phẩm"));
  }, [id]);

  if (error) return <div role="alert" className="alert alert-danger">{error}</div>;
  if (!listing) return <p className="muted">Đang tải…</p>;
  if (listing.targets.some((t) => t.status === "QUEUED" || t.status === "RUNNING")) {
    return (
      <div className="card empty">
        <div className="title">Sản phẩm đang được đăng</div>
        <p className="muted">Chờ đăng xong rồi sửa.</p>
        <Link href={`/publish/${id}`} className="btn">Xem tiến độ</Link>
      </div>
    );
  }
  return <PublishForm listing={listing} />;
}
