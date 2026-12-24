import { cn } from "cn";
import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SellerShell } from "@/components/seller/SellerShell";
import { OperatorsCard } from "@/components/seller/OperatorsCard";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import { adminDb } from "@/lib/db/admin";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import { getOperators } from "@/lib/seller/operators";
import { StatusBadge } from "@/components/panel/StatusBadge";
import { tSeller, tSellerDynamic } from "@/lib/seller/i18n";
import { getSellerSettings } from "@/lib/seller/queries";
import { requireSeller } from "@/lib/seller/require-seller";

async function SettingsContent() {
  await connection();
  const session = await requireSeller({ allowE2EFixtureReadOnly: true });
  const isFixture = isE2EFixturesEnabled() && !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const [settings, operators] = await Promise.all([
    getSellerSettings(session.workspaceId),
    isFixture
      ? { operators: [], max: 3 }
      : getOperators(adminDb(), session).catch((err) => {
          console.error(
            "[kabinet] operatorlar xatosi:",
            sanitizeAdminError(err instanceof Error ? err.message : String(err)),
          );
          return null;
        }),
  ]);
  const op = (key: string) => tSellerDynamic(`seller.operators.${key}`);

  return (
    <SellerShell
      active="settings"
      workspaceName={session.workspaceName}
      telegramConnected={session.telegramConnected}
      access={session.access}
      labels={{
        brand: tSeller("seller.brand"),
        overview: tSeller("seller.nav.overview"),
        orders: tSeller("seller.nav.orders"),
        funnels: tSeller("seller.nav.funnels"),
        settings: tSeller("seller.nav.settings"),
        logout: tSeller("seller.nav.logout"),
        telegramDisconnected: tSeller("seller.banner.telegramDisconnected"),
      }}
    >
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {tSeller("seller.settings.title")}
          </h1>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {session.workspaceName}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">
                  {tSeller("seller.settings.shopName")}
                </span>
                <span className="font-medium">
                  {settings?.workspaceName ?? session.workspaceName}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">
                  {tSeller("seller.settings.accountEmail")}
                </span>
                <span>{session.email}</span>
              </div>
              <div className="pt-2">
                <Link
                  href="/kabinet/parol"
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                >
                  {tSeller("seller.settings.changePasswordLink")}
                </Link>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{tSeller("seller.nav.connections")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {(
                [
                  ["telegramTitle", settings?.telegramConnected],
                  ["metaTitle", settings?.metaCapiConnected],
                  ["atmosTitle", settings?.atmosConnected],
                ] as const
              ).map(([key, connected]) => (
                <div key={key} className="flex items-center justify-between gap-3">
                  <span className="text-slate-600">{tSeller(`seller.settings.${key}`)}</span>
                  <StatusBadge
                    label={tSeller(connected ? "seller.settings.connected" : "seller.settings.notConnected")}
                    tone={connected ? "emerald" : "neutral"}
                  />
                </div>
              ))}
              <Link href="/kabinet/ulanishlar" className={cn(buttonVariants(), "h-11 w-full")}>
                {tSeller("seller.settings.openConnections")}
              </Link>
            </CardContent>
          </Card>
        </div>

        {operators ? (
          <OperatorsCard
            initialMembers={operators.operators}
            networkError={tSeller("seller.connections.networkError")}
            labels={{
              title: op("title"),
              description:
                operators.max === null
                  ? op("description")
                  : `${op("description")} ${tSeller("seller.operators.used", {
                      used: operators.operators.length,
                      max: operators.max,
                    })}`,
              emailLabel: op("emailLabel"),
              emailPlaceholder: op("emailPlaceholder"),
              addButton: op("add"),
              addingButton: op("adding"),
              empty: op("empty"),
              mustChangeBadge: op("mustChange"),
              activeBadge: op("active"),
              resetButton: op("reset"),
              removeButton: op("remove"),
              removeConfirm: op("removeConfirm"),
              tempPasswordTitle: op("tempTitle"),
              tempPasswordWarning: op("tempWarning"),
              copyButton: op("copy"),
              copiedButton: op("copied"),
            }}
          />
        ) : null}

      </div>
    </SellerShell>
  );
}

export default function KabinetSettingsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <SettingsContent />
    </Suspense>
  );
}
