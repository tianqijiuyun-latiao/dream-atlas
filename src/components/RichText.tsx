import React from 'react';
import { tokenizeRichText } from '../core/dualLink';

interface RichTextProps {
  text: string;
  preserveLines?: boolean;
}

export const RichText: React.FC<RichTextProps> = ({ text, preserveLines = true }) => {
  const lines = preserveLines ? text.split('\n') : [text];
  return (
    <>
      {lines.map((line, li) => (
        <React.Fragment key={li}>
          {tokenizeRichText(line).map((seg, si) => {
            if (seg.kind === 'entity') {
              return (
                <span key={si} className="inline-entity">
                  {seg.text}
                </span>
              );
            }
            if (seg.kind === 'person') {
              return (
                <span key={si} className="inline-person">
                  {seg.text}
                </span>
              );
            }
            return <React.Fragment key={si}>{seg.text}</React.Fragment>;
          })}
          {preserveLines && li < lines.length - 1 && <br />}
        </React.Fragment>
      ))}
    </>
  );
};
