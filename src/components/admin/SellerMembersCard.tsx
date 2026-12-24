"use client";

import {
  MembersCard,
  type MemberRow,
  type MembersCardLabels,
} from "@/components/panel/MembersCard";
import {
  addSellerMemberAction,
  removeSellerMemberAction,
  resetSellerMemberPasswordAction,
} from "@/lib/admin/actions";

export function SellerMembersCard({
  workspaceId,
  sellerSlug,
  ownerLabel,
  networkError,
  initialMembers,
  labels,
}: {
  workspaceId: string;
  sellerSlug: string;
  ownerLabel: string;
  networkError: string;
  initialMembers: MemberRow[];
  labels: MembersCardLabels;
}) {
  const target = { workspaceId, sellerSlug };
  return (
    <MembersCard
      initialMembers={initialMembers}
      newMemberRoleLabel={ownerLabel}
      networkError={networkError}
      labels={labels}
      actions={{
        add: (email) => addSellerMemberAction({ ...target, email }),
        reset: (userId) => resetSellerMemberPasswordAction({ ...target, userId }),
        remove: (userId) => removeSellerMemberAction({ ...target, userId }),
      }}
    />
  );
}
