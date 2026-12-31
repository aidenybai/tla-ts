enum Status {
  Open,
  Sent,
}

const names: string[] = [];
let status = Status.Open;

export const send = () => {
  status = Status.Sent;
  names[status].toUpperCase();
};
