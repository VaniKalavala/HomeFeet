import React from 'react';

// Text with its web links made clickable (e.g. Facebook's Lead Ads terms link in an error).
const LinkText: React.FC<{ text?: string }> = ({ text }) => (
  <>
    {String(text || '').split(/(https?:\/\/\S*[^\s.,;:)'"])/g).map((part, i) => (i % 2
      ? <a key={i} href={part} target="_blank" rel="noreferrer" className="break-all font-semibold underline">{part}</a>
      : part))}
  </>
);

export default LinkText;
