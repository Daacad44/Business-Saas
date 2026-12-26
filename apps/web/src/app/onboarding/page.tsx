"use client";

import { AuthGate } from "@/components/auth-gate";
import { OnboardingWizard } from "@/features/onboarding/onboarding-wizard";

export default function OnboardingPage() {
  return (
    <AuthGate requireBusiness={false}>
      <OnboardingWizard />
    </AuthGate>
  );
}
