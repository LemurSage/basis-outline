import MarkdownIt from "markdown-it";
import * as React from "react";
import styled from "styled-components";
import { s } from "@shared/styles";

// Raw HTML is escaped, so model output can't inject markup.
const md = new MarkdownIt({ html: false, linkify: true, breaks: true });

const defaultLinkOpen =
  md.renderer.rules.link_open ??
  ((tokens, idx, options, _env, self) =>
    self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet("target", "_blank");
  tokens[idx].attrSet("rel", "noopener noreferrer");
  return defaultLinkOpen(tokens, idx, options, env, self);
};

/** Model output sometimes wraps a document title in brackets; unwrap it. */
function tidy(text: string) {
  return text.replace(/\[([^\]\n]{2,80})\](?!\()/g, "$1");
}

type Props = { children: string };

function Markdown({ children }: Props) {
  const html = React.useMemo(() => md.render(tidy(children)), [children]);
  return <Content dir="auto" dangerouslySetInnerHTML={{ __html: html }} />;
}

const Content = styled.div`
  color: ${s("text")};
  font-size: 15px;
  line-height: 1.6;
  overflow-wrap: anywhere;

  > *:first-child {
    margin-top: 0;
  }
  > *:last-child {
    margin-bottom: 0;
  }

  p,
  ul,
  ol,
  pre,
  table,
  blockquote {
    margin: 0 0 0.75em;
  }

  h1,
  h2,
  h3,
  h4 {
    font-size: 15px;
    font-weight: 600;
    margin: 1em 0 0.4em;
  }

  ul,
  ol {
    padding-inline-start: 1.4em;
  }

  li {
    margin: 0.2em 0;
  }

  a {
    color: ${s("accent")};
    text-decoration: none;

    &:hover {
      text-decoration: underline;
    }
  }

  code {
    font-family: ${s("fontFamilyMono")};
    font-size: 13px;
    background: ${s("backgroundSecondary")};
    border-radius: 4px;
    padding: 2px 4px;
  }

  pre {
    background: ${s("backgroundSecondary")};
    border-radius: 6px;
    padding: 10px 12px;
    overflow-x: auto;

    code {
      background: none;
      padding: 0;
    }
  }

  blockquote {
    border-inline-start: 3px solid ${s("divider")};
    padding-inline-start: 12px;
    color: ${s("textSecondary")};
  }

  table {
    display: block;
    overflow-x: auto;
    border-collapse: collapse;
    font-size: 14px;
  }

  th,
  td {
    border: 1px solid ${s("divider")};
    padding: 4px 8px;
    text-align: start;
    vertical-align: top;
  }

  th {
    background: ${s("backgroundSecondary")};
    font-weight: 600;
  }

  hr {
    border: 0;
    border-top: 1px solid ${s("divider")};
    margin: 1em 0;
  }
`;

export default React.memo(Markdown);
