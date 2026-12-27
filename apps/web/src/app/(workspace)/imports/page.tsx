import { Suspense } from "react";
import { ImportsPage } from "@/features/imports/components/imports-page";

export default function Page() {
  return (
    <Suspense>
      <ImportsPage />
    </Suspense>
  );
}
