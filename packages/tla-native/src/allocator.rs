use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::UnsafeCell;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, Ordering};

const CLASS_SIZE: usize = 16;
const CLASS_COUNT: usize = 16;
const LARGEST_POOLED_SIZE: usize = CLASS_SIZE * CLASS_COUNT;
const CHUNK_SIZE: usize = 1 << 16;

struct Pools {
    free_lists: [*mut u8; CLASS_COUNT],
    chunk_next: *mut u8,
    chunk_end: *mut u8,
}

pub struct PoolAllocator {
    is_locked: AtomicBool,
    pools: UnsafeCell<Pools>,
}

unsafe impl Sync for PoolAllocator {}

impl PoolAllocator {
    pub const fn new() -> PoolAllocator {
        PoolAllocator {
            is_locked: AtomicBool::new(false),
            pools: UnsafeCell::new(Pools { free_lists: [null_mut(); CLASS_COUNT], chunk_next: null_mut(), chunk_end: null_mut() }),
        }
    }

    fn lock(&self) {
        while self.is_locked.swap(true, Ordering::Acquire) {
            std::hint::spin_loop();
        }
    }

    fn unlock(&self) {
        self.is_locked.store(false, Ordering::Release);
    }
}

fn is_pooled(layout: &Layout) -> bool {
    layout.size() <= LARGEST_POOLED_SIZE && layout.align() <= CLASS_SIZE
}

fn get_class(size: usize) -> usize {
    (size.max(1) - 1) / CLASS_SIZE
}

unsafe impl GlobalAlloc for PoolAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if !is_pooled(&layout) {
            return unsafe { System.alloc(layout) };
        }
        let class = get_class(layout.size());
        self.lock();
        let pools = unsafe { &mut *self.pools.get() };
        let head = pools.free_lists[class];
        let block = if !head.is_null() {
            pools.free_lists[class] = unsafe { *(head as *mut *mut u8) };
            head
        } else {
            let size = (class + 1) * CLASS_SIZE;
            if (pools.chunk_end as usize) - (pools.chunk_next as usize) < size {
                let chunk = unsafe { System.alloc(Layout::from_size_align_unchecked(CHUNK_SIZE, CLASS_SIZE)) };
                if chunk.is_null() {
                    self.unlock();
                    return null_mut();
                }
                pools.chunk_next = chunk;
                pools.chunk_end = unsafe { chunk.add(CHUNK_SIZE) };
            }
            let block = pools.chunk_next;
            pools.chunk_next = unsafe { block.add(size) };
            block
        };
        self.unlock();
        block
    }

    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        if !is_pooled(&layout) {
            return unsafe { System.dealloc(pointer, layout) };
        }
        let class = get_class(layout.size());
        self.lock();
        let pools = unsafe { &mut *self.pools.get() };
        unsafe { *(pointer as *mut *mut u8) = pools.free_lists[class] };
        pools.free_lists[class] = pointer;
        self.unlock();
    }

    unsafe fn realloc(&self, pointer: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        let new_layout = unsafe { Layout::from_size_align_unchecked(new_size, layout.align()) };
        if !is_pooled(&layout) && !is_pooled(&new_layout) {
            return unsafe { System.realloc(pointer, layout, new_size) };
        }
        if is_pooled(&layout) && is_pooled(&new_layout) && get_class(layout.size()) == get_class(new_size) {
            return pointer;
        }
        let new_pointer = unsafe { self.alloc(new_layout) };
        if !new_pointer.is_null() {
            unsafe {
                std::ptr::copy_nonoverlapping(pointer, new_pointer, layout.size().min(new_size));
                self.dealloc(pointer, layout);
            }
        }
        new_pointer
    }
}
