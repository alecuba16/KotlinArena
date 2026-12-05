/**
 * The small "Extra" label shown next to an extra module's number or title (course: extra in
 * content/course.yaml): a module of Kotlin Arena's own, after the course, that is not part of the
 * University of Helsinki's MOOC. Shown wherever a module's number or MOOC section would be.
 */
import { useT } from "../i18n.ts";

export default function ExtraTag({ module: m }: { module: { course: string } | undefined | null }) {
  const T = useT();
  if (m?.course !== "extra") return null;
  return (
    <span className="extra-tag" title={T("extra_tag_title")}>
      {T("extra_tag_label")}
    </span>
  );
}
