"use client";

import { useParams } from "next/navigation";

import TasksPage from "@/components/tasks/TasksPage";

export default function OrganizationTasksPage() {
  const { id } = useParams<{ id: string }>();
  return <TasksPage organizationId={id} />;
}
