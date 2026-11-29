import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pointAlongLeg} from '../../src/RoadtripPlanner/wwwroot/planner.mjs';

// Unequal sections, duplicate vertices and a road that doubles back.
const leg = {distanceKm:600,coordinates:[[0,0],[0,1],[0,1],[0,4],[0,2]]};
const close = (actual,expected) => assert.ok(Math.abs(actual-expected)<1e-8,`${actual} differs from ${expected}`);
test('kilometres follow cumulative road distance instead of a straight city-to-city line', () => {
  const point = pointAlongLeg(leg,250,'km');
  close(point.latitude,0); close(point.longitude,2.5);
  close(point.distanceKm,250); close(point.percentage,250/6);
});
test('percentage follows the road through a bend and the return direction', () => {
  close(pointAlongLeg(leg,75).longitude,3.5);
  close(pointAlongLeg({...leg,coordinates:[...leg.coordinates].reverse()},25).longitude,3.5);
  const bent = {distanceKm:200,coordinates:[[0,0],[0,1],[1,1]]};
  const point = pointAlongLeg(bent,50);
  close(point.latitude,0); close(point.longitude,1);
});
test('kilometres and percentages locate the same point', () => {
  const byKm = pointAlongLeg(leg,180,'km'), byPercent = pointAlongLeg(leg,30,'percent');
  close(byKm.longitude,byPercent.longitude); close(byKm.distanceKm,byPercent.distanceKm);
});
test('geometry interpolation crosses the date line along the short segment', () => {
  const point = pointAlongLeg({distanceKm:222,coordinates:[[0,179],[0,-179]]},50);
  close(point.longitude,-180); close(point.latitude,0);
});
test('endpoints, out-of-range input and non-finite input cannot create misleading stops', () => {
  for (const [amount,unit] of [[0,'km'],[600,'km'],[601,'km'],[-5,'km'],[0,'percent'],[100,'percent'],[101,'percent'],[NaN,'km'],[Infinity,'percent'],[50,'unknown']])
    assert.throws(()=>pointAlongLeg(leg,amount,unit),RangeError);
});
test('unavailable, stationary or invalid geometry cannot create a route position', () => {
  for (const input of [null,{...leg,distanceKm:0},{...leg,coordinates:[]},{...leg,coordinates:[[0,0],[0,0]]},{...leg,coordinates:[[91,0],[0,0]]},{...leg,coordinates:[[0,NaN],[0,0]]}])
    assert.throws(()=>pointAlongLeg(input,50),RangeError);
});
