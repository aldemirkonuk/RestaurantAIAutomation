/**
 * The three floor routes, each behind its frame (switch, role, ground). One
 * lazy chunk: a house with `floor_checker` off downloads none of the floor
 * until a floor path is asked for, and then only the frame's answer.
 */

import FloorBoard from './FloorBoard';
import FloorBuilder from './FloorBuilder';
import { FloorFrame } from './FloorFrame';
import FloorMe from './FloorMe';

export function FloorBoardRoute() {
  return (
    <FloorFrame need="manager">
      <FloorBoard />
    </FloorFrame>
  );
}

export function FloorBuilderRoute() {
  return (
    <FloorFrame need="manager">
      <FloorBuilder />
    </FloorFrame>
  );
}

export function FloorMeRoute() {
  return (
    <FloorFrame need="member" chromeFree>
      <FloorMe />
    </FloorFrame>
  );
}
