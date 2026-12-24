export function createSingleFlightRequest<T>() {
  let inFlight: { key: string; promise: Promise<T> } | null = null;

  return (key: string, request: () => Promise<T>): Promise<T> => {
    if (inFlight?.key === key) return inFlight.promise;

    const promise = Promise.resolve().then(request);
    inFlight = { key, promise };

    const clearIfCurrent = () => {
      if (inFlight?.promise === promise) inFlight = null;
    };
    void promise.then(clearIfCurrent, clearIfCurrent);

    return promise;
  };
}
