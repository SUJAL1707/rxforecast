import { Database } from "lucide-react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useDataset } from "@/lib/dataset";
import { cn } from "@/lib/utils";

const label = (freq: string) => freq.charAt(0).toUpperCase() + freq.slice(1);

export function DatasetSwitcher({ className }: { className?: string }) {
  const { samples, upload, activeId, setActive, isLoading } = useDataset();
  if (isLoading) return <Skeleton className={cn("h-9 w-44", className)} />;
  return (
    <Select value={activeId} onValueChange={setActive}>
      <SelectTrigger className={cn("w-auto min-w-44", className)} aria-label="Active dataset">
        <span className="flex min-w-0 items-center gap-2">
          <Database className="size-3.5 shrink-0 text-muted-foreground" />
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent align="end" className="min-w-60">
        <SelectGroup>
          <SelectLabel>Sample data</SelectLabel>
          {samples.map((d) => (
            <SelectItem key={d.dataset_id} value={d.dataset_id}>
              {label(d.frequency)} sample
            </SelectItem>
          ))}
        </SelectGroup>
        {upload && (
          <>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>Your upload</SelectLabel>
              <SelectItem value={upload.dataset_id}>
                <span className="block max-w-48 truncate">{upload.name}</span>
              </SelectItem>
            </SelectGroup>
          </>
        )}
      </SelectContent>
    </Select>
  );
}
