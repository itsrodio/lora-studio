import { Checkbox } from "@/components/ui/checkbox";

interface GallerySelectionCheckboxProps {
  checked: boolean;
  visible: boolean;
  label: string;
  onToggle: () => void;
}

export function GallerySelectionCheckbox({
  checked,
  visible,
  label,
  onToggle,
}: GallerySelectionCheckboxProps) {
  return (
    <div
      data-gallery-interactive="true"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`absolute top-2 left-2 z-10 transition-opacity duration-150 ${
        visible
          ? "opacity-100"
          : "opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100"
      }`}
    >
      <Checkbox
        aria-label={label}
        checked={checked}
        onCheckedChange={onToggle}
        className="size-5 rounded-full border-[1.5px] border-white/85 bg-black/45 shadow-sm backdrop-blur-sm transition-all duration-150 hover:scale-105 hover:border-white hover:bg-black/70 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/60 data-checked:border-primary data-checked:bg-primary data-checked:text-zinc-950 data-checked:shadow-md dark:bg-black/45 dark:hover:bg-black/70 dark:data-checked:border-primary dark:data-checked:bg-primary dark:data-checked:text-zinc-950"
      />
    </div>
  );
}
