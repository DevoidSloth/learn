// Starter programs for the code playground. Each shows a different kind of picture.
export const EXAMPLES: { name: string; code: string }[] = [
  {
    name: "Binary search",
    code: `// @title Binary search for 23
function search(a, target) {
  let lo = 0, hi = a.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (a[mid] === target) return mid;
    if (a[mid] < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}
search([2, 5, 8, 12, 16, 23, 38, 56, 72], 23);`,
  },
  {
    name: "Bubble sort",
    code: `// @title Bubble sort
// @bars a
const a = [5, 2, 8, 1, 9, 3];
for (let end = a.length - 1; end > 0; end--) {
  for (let j = 0; j < end; j++) {
    if (a[j] > a[j + 1]) {
      [a[j], a[j + 1]] = [a[j + 1], a[j]];
    }
  }
}`,
  },
  {
    name: "Reverse a linked list",
    code: `// @title Reverse a linked list
// @skip build
function build(vals) {
  let head = null;
  for (let i = vals.length - 1; i >= 0; i--) head = { val: vals[i], next: head };
  return head;
}
function reverse(head) {
  let prev = null;
  let cur = head;
  while (cur) {
    const next = cur.next;
    cur.next = prev;
    prev = cur;
    cur = next;
  }
  return prev;
}
reverse(build([1, 2, 3, 4]));`,
  },
  {
    name: "BST insert",
    code: `// @title Insert into a binary search tree
function insert(node, val) {
  if (node === null) return { val, left: null, right: null };
  if (val < node.val) node.left = insert(node.left, val);
  else node.right = insert(node.right, val);
  return node;
}
let root = null;
for (const v of [8, 3, 10, 1, 6, 14]) {
  root = insert(root, v);
}`,
  },
  {
    name: "Breadth-first search",
    code: `// @title Breadth-first search from A
// @graph graph
const graph = {
  A: ["B", "C"],
  B: ["A", "D", "E"],
  C: ["A", "F"],
  D: ["B"],
  E: ["B", "F"],
  F: ["C", "E"],
};
const visited = new Set(["A"]);
const queue = ["A"];
while (queue.length > 0) {
  const node = queue.shift();
  for (const next of graph[node]) {
    if (!visited.has(next)) {
      visited.add(next);
      queue.push(next);
    }
  }
}`,
  },
  {
    name: "Fibonacci (recursion)",
    code: `// @title Why naive Fibonacci repeats work
function fib(n) {
  if (n < 2) return n;
  return fib(n - 1) + fib(n - 2);
}
fib(5);`,
  },
  {
    name: "LCS (DP table)",
    code: `// @title Longest common subsequence
const a = "ACDB", b = "ABCB";
const dp = [];
for (let i = 0; i <= a.length; i++) dp.push(new Array(b.length + 1).fill(0));
for (let i = 1; i <= a.length; i++) {
  for (let j = 1; j <= b.length; j++) {
    if (a[i - 1] === b[j - 1]) dp[i][j] = dp[i - 1][j - 1] + 1;
    else dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
  }
}
console.log(dp[a.length][b.length]);`,
  },
  {
    name: "Heap push",
    code: `// @title Pushing onto a min-heap
// @heap heap
const heap = [];
function push(x) {
  heap.push(x);
  let i = heap.length - 1;
  while (i > 0) {
    const parent = Math.floor((i - 1) / 2);
    if (heap[parent] <= heap[i]) break;
    [heap[parent], heap[i]] = [heap[i], heap[parent]];
    i = parent;
  }
}
for (const x of [7, 4, 9, 2, 5, 1]) push(x);`,
  },
  {
    name: "Two sum (hash map)",
    code: `// @title Two sum with a hash map
function twoSum(nums, target) {
  const seen = new Map();
  for (let i = 0; i < nums.length; i++) {
    const need = target - nums[i];
    if (seen.has(need)) return [seen.get(need), i];
    seen.set(nums[i], i);
  }
  return null;
}
twoSum([4, 9, 2, 7, 11], 9);`,
  },
  {
    name: "Merge sort",
    code: `// @title Merge sort on 6 numbers
function mergeSort(a) {
  if (a.length <= 1) return a;
  const mid = Math.floor(a.length / 2);
  const left = mergeSort(a.slice(0, mid));
  const right = mergeSort(a.slice(mid));
  return merge(left, right);
}
function merge(left, right) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] <= right[j]) {
      out.push(left[i]);
      i++;
    } else {
      out.push(right[j]);
      j++;
    }
  }
  while (i < left.length) {
    out.push(left[i]);
    i++;
  }
  while (j < right.length) {
    out.push(right[j]);
    j++;
  }
  return out;
}
mergeSort([38, 27, 43, 3, 9, 82]);`,
  },
  {
    name: "Dijkstra",
    code: `// @title Dijkstra from A
// @graph graph directed
const graph = {
  A: [["B", 4], ["C", 1]],
  B: [["D", 1]],
  C: [["B", 2], ["D", 5]],
  D: [["E", 3]],
  E: []
};
function dijkstra(graph, source) {
  const dist = {};
  for (const node in graph) {
    dist[node] = Infinity;
  }
  dist[source] = 0;
  const visited = new Set();
  while (visited.size < Object.keys(graph).length) {
    let current = null;
    for (const node in graph) {
      if (!visited.has(node) && (current === null || dist[node] < dist[current])) {
        current = node;
      }
    }
    if (dist[current] === Infinity) break;
    visited.add(current);
    for (const [neighbor, weight] of graph[current]) {
      if (dist[current] + weight < dist[neighbor]) {
        dist[neighbor] = dist[current] + weight;
      }
    }
  }
  return dist;
}
dijkstra(graph, "A");`,
  },
  {
    name: "Delete from a linked list",
    code: `// @title Delete 4 from a linked list
// @skip build
function build(values) {
  let head = null;
  for (let k = values.length - 1; k >= 0; k--) {
    head = { val: values[k], next: head };
  }
  return head;
}
function deleteValue(head, target) {
  if (head === null) return null;
  if (head.val === target) return head.next;
  let prev = head;
  let curr = head.next;
  while (curr !== null && curr.val !== target) {
    prev = curr;
    curr = curr.next;
  }
  if (curr !== null) prev.next = curr.next;
  return head;
}
const head = build([7, 3, 9, 4, 6]);
deleteValue(head, 4);`,
  },
  {
    name: "Inorder traversal (stack)",
    code: `// @title Iterative inorder traversal
const root = {
  val: 4,
  left: {
    val: 2,
    left: { val: 1, left: null, right: null },
    right: { val: 3, left: null, right: null }
  },
  right: {
    val: 6,
    left: { val: 5, left: null, right: null },
    right: null
  }
};
function inorder(root) {
  const stack = [];
  const result = [];
  let node = root;
  while (node !== null || stack.length > 0) {
    while (node !== null) {
      stack.push(node);
      node = node.left;
    }
    node = stack.pop();
    result.push(node.val);
    node = node.right;
  }
  return result;
}
inorder(root);`,
  },
];
