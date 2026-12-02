import type { Metadata } from "next";
import { SceneEditor } from "../../scene-editor";

export const metadata: Metadata = { title: "Mockup · sửa cảnh" };

export default function SceneEditorPage() {
  return <SceneEditor />;
}
