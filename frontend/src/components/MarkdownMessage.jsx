import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

// Render assistant Markdown without allowing raw HTML to execute.
export default function MarkdownMessage({ content, streaming = false }) {
  const visibleContent = streaming
    ? content.replace(/\[doc:[0-9a-f-]{36}\]/gi, '[source pending]')
    : content;
  return <div className="message-markdown">
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml
      components={{
        a({ href, children }) {
          return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
        },
      }}>
      {visibleContent}
    </ReactMarkdown>
  </div>;
}
