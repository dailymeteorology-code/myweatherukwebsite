/* The picture of a story: its own, or a sky. Whatever its shape it is never cut in two: a picture that is taller than the place it has (a map, a
   graphic made for a phone) stands whole at one side, over a soft copy of itself. */
import React, { useState } from 'react';
import { pictureOf, sized } from './stories';

export default function Cover({ a, sky, big = false, hero = false }) {
  const src = pictureOf(a), [bad, setBad] = useState(false), [tall, setTall] = useState(false), own = src && !bad && !(hero && !a.image_url);
  const look = (e) => { const i = e.currentTarget; if (i.naturalWidth && i.naturalWidth / i.naturalHeight < 1.25) setTall(true); };
  const address = own ? sized(src, big ? 1600 : 720) : `/story-skies/${sky}${big ? '' : '-s'}.webp`;
  return (
    <div className={`ns-cover${tall ? ' is-tall' : ''}`} aria-hidden="true">
      <img className="ns-pic" src={address} alt="" loading={big ? 'eager' : 'lazy'} decoding="async" onLoad={own ? look : undefined} onError={own ? () => { setTall(false); setBad(true); } : undefined} />
      {tall && !hero && <img className="ns-whole" src={address} alt="" />}
    </div>
  );
}
