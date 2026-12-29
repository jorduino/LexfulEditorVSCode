/** A document as the list endpoint returns it. There is no `content` here. */
export interface DocumentSummary {
  id: string;
  name: string;
  organization_id: string;
  organization_name: string;
  created_at: string;
  updated_at: string;
  /** When it was archived, if it was. */
  deleted_at?: string | null;
  metadata?: { app_url?: string };
}

/** A document fetched by id, which does include its Markdown. */
export interface LexfulDocument extends DocumentSummary {
  content: string;
}

/** One row in the sidebar. `kind` is how the code tells the two apart. */
export type TreeNode = OrganizationNode | DocumentNode;

export interface OrganizationNode {
  kind: "organization";
  id: string;
  name: string;
  documents: DocumentNode[];
}

export interface DocumentNode {
  kind: "document";
  document: DocumentSummary;
}
