import union from "lodash-es/union.js";

let users: { id: number }[] = [];

export const addUser = (id: 1 | 2) => {
  if (users.length < 2) users = union(users, [{ id }]);
};

export const isEveryUserUnique = () => new Set(users.map((user) => user.id)).size === users.length;
