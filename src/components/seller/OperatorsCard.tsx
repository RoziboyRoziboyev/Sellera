"use client";

import {
  MembersCard,
  type MemberRow,
  type MembersCardLabels,
} from "@/components/panel/MembersCard";
import {
  addOperatorAction,
  removeOperatorAction,
  resetOperatorPasswordAction,
} from "@/lib/seller/actions";

const actions = {
  add: (email: string) => addOperatorAction({ email }),
  reset: (userId: string) => resetOperatorPasswordAction({ userId }),
  remove: (userId: string) => removeOperatorAction({ userId }),
};

export function OperatorsCard(props: {
  initialMembers: MemberRow[];
  networkError: string;
  labels: MembersCardLabels;
}) {
  return <MembersCard {...props} actions={actions} />;
}
