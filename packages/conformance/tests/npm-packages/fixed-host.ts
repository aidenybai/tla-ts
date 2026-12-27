// HACK: lodash-es counts calls less than 16 ms apart, and a clock of NaN keeps that count out of the state
Date.now = () => Number.NaN;
Math.random = () => 0.5;
