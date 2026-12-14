import type { Meta, StoryObj } from "@storybook/react";

import { Tag } from "@/shared/ui/tag";

const meta: Meta<typeof Tag> = {
  title: "shared/Tag",
  component: Tag,
  args: {
    tag: "Next.js",
  },
};

export default meta;

type Story = StoryObj<typeof Tag>;

export const Default: Story = {
  args: {
    tag: "Next.js",
  },
};

export const WithLink: Story = {
  args: {
    tag: "Link",
    href: "#",
  },
};

export const CustomLabel: Story = {
  args: {
    tag: "next.js",
    label: "NEXT.JS",
  },
};
